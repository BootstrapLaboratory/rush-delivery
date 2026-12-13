// Trusted fixture only. Create the registry/CA/credentials inside a separate
// operator-owned network. No production trust store or socket is modified.
import assert from "node:assert/strict";
import { parsePackageManifest } from "../../../src/stages/package-stage/package-manifest.ts";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { gunzipSync, zstdDecompressSync } from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";
const self = fileURLToPath(import.meta.url);
const COSIGN =
  "ghcr.io/sigstore/cosign/cosign@sha256:d91bc4e7e95e8d2f549c747a72dc174f90579e410a1695f57f686674f84ce849";
const digest = (b) => "sha256:" + createHash("sha256").update(b).digest("hex");
function command(bin, args, opts = {}) {
  try {
    return execFileSync(bin, args, {
      timeout: 150000,
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 24 << 20,
      ...opts,
    });
  } catch (e) {
    throw Error(
      "Live fixture: " +
        bin +
        " " +
        (bin === "docker"
          ? args[0]
          : bin === "dagger"
            ? args.includes("run")
              ? args[args.indexOf("run") + 3]
              : "invoke"
            : "setup") +
        " failed",
    );
  }
}
export function localRegistry(f, workspace, engine) {
  assert.equal(
    process.env.RD_PHASE6_DISPOSABLE_ENGINE,
    engine,
    "Set RD_PHASE6_DISPOSABLE_ENGINE to the dedicated candidate engine name to authorize its restart",
  );
  const id = randomBytes(6).toString("hex"),
    dir = path.join(f.scratch, "live"),
    pass = randomBytes(20).toString("hex"),
    token = randomBytes(20).toString("hex"),
    user = "fixture";
  fs.mkdirSync(dir, { mode: 0o700 });
  const docker = (...a) => command("docker", a).toString().trim();
  assert.equal(
    docker("inspect", "--format", "{{.Config.Image}}", engine),
    "registry.dagger.io/engine@sha256:69a81f87f91fcf185f04500a6b3509dd00a5a6d0728c85032ee3edcfd9c380a0",
  );
  const ca = path.join(dir, "ca.crt"),
    caKey = path.join(dir, "ca.key"),
    key = path.join(dir, "tls.key"),
    cert = path.join(dir, "tls.crt"),
    csr = path.join(dir, "tls.csr");
  let reg, verifier;
  const close = () => {
    if (verifier) {
      docker("rm", "-fv", verifier);
      verifier = undefined;
    }
    if (reg) {
      docker("rm", "-fv", reg);
      reg = undefined;
    }
  };
  try {
    // Load the CA at engine startup, then discover the assigned address.
    command("openssl", [
      "req",
      "-new",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=Rush Delivery Phase 6 Fixture",
      "-keyout",
      caKey,
      "-out",
      ca,
    ]);
    docker(
      "cp",
      ca,
      engine + ":/usr/local/share/ca-certificates/rd-phase6-" + id + ".crt",
    );
    docker("exec", engine, "update-ca-certificates");
    docker("restart", engine);
    const ip = docker(
      "inspect",
      "--format",
      "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}",
      engine,
    );
    assert.match(
      ip,
      /^(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)\d+(?:\.\d+){1,2}$/,
    );
    const port = 35000 + (randomBytes(2).readUInt16BE() % 19000),
      addr = ip + ":" + port,
      prefix = "fixture/managed-" + id;
    command("openssl", [
      "req",
      "-new",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-subj",
      "/CN=" + ip,
      "-keyout",
      key,
      "-out",
      csr,
    ]);
    const ext = path.join(dir, "san");
    fs.writeFileSync(
      ext,
      "subjectAltName=IP:" + ip + "\nextendedKeyUsage=serverAuth\n",
    );
    command("openssl", [
      "x509",
      "-req",
      "-in",
      csr,
      "-CA",
      ca,
      "-CAkey",
      caKey,
      "-CAcreateserial",
      "-days",
      "1",
      "-extfile",
      ext,
      "-out",
      cert,
    ]);
    const hash = command(
      "perl",
      [
        "-e",
        "chomp(my $p=<STDIN>); print crypt($p,q{$2b$05$GZSWp6obKP/3kTkMAjI72e});",
      ],
      { input: token + "\n" },
    ).toString();
    assert.match(hash, /^\$2b\$05\$.{53}$/);
    const auth = path.join(dir, "htpasswd");
    fs.writeFileSync(auth, user + ":" + hash + "\n", { mode: 0o600 });
    reg = docker(
      "create",
      "--name",
      "rd-accept-reg-" + id,
      "--network",
      "container:" + engine,
      "-e",
      "REGISTRY_HTTP_ADDR=" + addr,
      "-e",
      "REGISTRY_HTTP_TLS_CERTIFICATE=/fixture.crt",
      "-e",
      "REGISTRY_HTTP_TLS_KEY=/fixture.key",
      "-e",
      "REGISTRY_AUTH=htpasswd",
      "-e",
      "REGISTRY_AUTH_HTPASSWD_REALM=fixture",
      "-e",
      "REGISTRY_AUTH_HTPASSWD_PATH=/fixture.auth",
      "registry:2.8.3",
    );
    for (const [src, dest] of [
      [cert, "crt"],
      [key, "key"],
      [auth, "auth"],
    ])
      docker("cp", src, reg + ":/fixture." + dest);
    docker("start", reg);
    function sdk(op, ...args) {
      return command(
        "dagger",
        ["-W", workspace, "-M", "--silent", "run", "node", self, op, ...args],
        {
          env: { ...process.env, RD_FIXTURE_SIGN_PASSWORD: pass },
          cwd: f.scratch,
        },
      );
    }
    const dockerConfig = path.join(dir, "registry.json");
    fs.writeFileSync(
      dockerConfig,
      JSON.stringify({
        auths: {
          [addr]: { auth: Buffer.from(user + ":" + token).toString("base64") },
        },
      }),
      { mode: 0o600 },
    );
    // The caller may itself be in a devcontainer with the Docker API proxied.
    // Read via an independent TLS client in the registry's network namespace;
    // no bind from the caller FS and no published port.
    // Use an independent TLS client in the fixture network; no published port
    // or workaround that disables certificate verification.
    verifier = docker(
      "create",
      "--network",
      "container:" + engine,
      "--entrypoint",
      "/bin/sh",
      "node:24.13.0-bookworm-slim",
      "-c",
      "sleep 1800",
    );
    docker("cp", ca, verifier + ":/ca.crt");
    docker("cp", dockerConfig, verifier + ":/auth.json");
    docker("start", verifier);
    const readScript =
      "const https=require('node:https'),fs=require('node:fs');const u=process.argv[1];const auth=Object.values(JSON.parse(fs.readFileSync('/auth.json')).auths)[0].auth;const req=https.get(u,{ca:fs.readFileSync('/ca.crt'),headers:{Authorization:'Basic '+auth,Accept:'application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json'}},r=>{if(r.statusCode!==200){r.resume();process.exitCode=1;return;}r.pipe(process.stdout);});req.setTimeout(15000,()=>req.destroy());req.on('error',()=>{process.exitCode=1;});";
    const get = (route) =>
      command("docker", [
        "exec",
        verifier,
        "node",
        "-e",
        readScript,
        "https://" + addr + "/v2/" + route,
      ]);
    const inventory = () => JSON.parse(get("_catalog")).repositories ?? [];
    assert.deepEqual(inventory(), []);
    sdk("generate", dir, id);
    const signing = fs.readFileSync(path.join(dir, "cosign.key"), "utf8"),
      pub = fs.readFileSync(path.join(dir, "cosign.pub"), "utf8");
    const envFile = path.join(dir, "release.env");
    const env = {
      RD_OCI_REGISTRY: addr,
      RD_OCI_PREFIX: prefix,
      RD_OCI_GHCR_USERNAME: user,
      RD_OCI_GHCR_TOKEN: token,
      RD_OCI_COSIGN_PRIVATE_KEY: signing.trim().replaceAll("\n", "\\n"),
      RD_OCI_COSIGN_PASSWORD: pass,
      RD_OCI_COSIGN_PUBLIC_KEY: pub.trim().replaceAll("\n", "\\n"),
    };
    fs.writeFileSync(
      envFile,
      Object.entries(env)
        .map(([k, v]) => k + "=" + v)
        .join("\n") + "\n",
      { mode: 0o600 },
    );
    return {
      env: envFile,
      inventory,
      close,
      async verify(dest, sha, expected) {
        const manifest = parsePackageManifest(
          fs.readFileSync(
            path.join(dest, ".dagger/runtime/package-manifest.json"),
            "utf8",
          ),
        );
        assert.equal(
          manifest.schema_version,
          "rush-delivery-package-manifest/v2",
        );
        assert.deepEqual(
          Object.keys(manifest.artifacts).sort(),
          [...expected].sort(),
        );
        for (const name of expected) {
          const a = manifest.artifacts[name],
            repo = prefix + "/" + name;
          assert.equal(a.status, "published");
          assert.equal(a.kind, "oci_image");
          assert.equal(a.source_revision, sha);
          assert.equal(a.repository, addr + "/" + repo);
          assert.equal(a.reference, a.repository + "@" + a.digest);
          assert.match(a.digest, /^sha256:[a-f0-9]{64}$/);
          const getBlob = (kind, pin) => {
            assert.match(pin, /^sha256:[a-f0-9]{64}$/);
            const b = get(repo + "/" + kind + "/" + pin);
            assert.equal(digest(b), pin);
            return b;
          };
          const m = JSON.parse(getBlob("manifests", a.digest));
          assert(m.config && m.layers.length);
          const config = getBlob("blobs", m.config.digest);
          assert.equal(
            JSON.parse(config).config.Labels[
              "org.opencontainers.image.revision"
            ],
            sha,
          );
          const clean = (b) => {
            for (const needle of [token, pass, "rd-phase6-private"])
              assert(!b.includes(needle), "secret in published bytes");
          };
          clean(config);
          let payload = false;
          for (const l of m.layers) {
            const b = getBlob("blobs", l.digest);
            const raw = l.mediaType.endsWith("gzip")
              ? gunzipSync(b, { maxOutputLength: 16 << 20 })
              : l.mediaType.endsWith("zstd")
                ? zstdDecompressSync(b, { maxOutputLength: 16 << 20 })
                : b;
            clean(raw);
            payload ||= raw.includes("Rush Delivery");
          }
          assert(payload);
          const documents = {};
          for (const role of ["sbom", "provenance", "scan"]) {
            const e = a.evidence[role];
            const file = path.resolve(dest, e.path);
            assert(file.startsWith(dest + "/"));
            const b = fs.readFileSync(file);
            assert.equal(digest(b), e.digest);
            documents[role] = JSON.parse(b);
          }
          const claims = JSON.parse(
            sdk("verify", dir, a.reference, dockerConfig),
          );
          for (const [i, role] of ["sbom", "provenance"].entries()) {
            const predicate = JSON.parse(Buffer.from(claims[i], "base64"));
            assert(
              predicate.subject.some(
                (s) => s.digest.sha256 === a.digest.slice(7),
              ),
            );
            assert.deepEqual(predicate.predicate, documents[role]);
          }
        }
      },
    };
  } catch (e) {
    close();
    throw e;
  }
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const [op, dir, arg, config] = process.argv.slice(2);
  const { dag, connection } = await import("../../../clients/dagger/core.js");
  await connection(async () => {
    assert.equal(await dag.version(), "v1.0.0-beta.32+1a5c6d85");
    const tool = dag.container().from(COSIGN),
      exec = { disableDaggerInDagger: true };
    if (op === "generate") {
      await tool
        .withEnvVariable("RD_FIXTURE_KEY_NONCE", arg)
        .withSecretVariable(
          "COSIGN_PASSWORD",
          dag.setSecret("fixture-key", process.env.RD_FIXTURE_SIGN_PASSWORD),
        )
        .withWorkdir("/keys")
        .withExec(
          [
            "/ko-app/cosign",
            "generate-key-pair",
            "--output-key-prefix",
            "/keys/cosign",
          ],
          exec,
        )
        .directory("/keys")
        .export(dir);
    } else {
      assert.equal(op, "verify");
      assert.match(
        arg,
        /^(?:10\.|172\.|192\.168\.)[0-9.]+:\d+\/fixture\/managed-[a-f0-9]+\/[a-z0-9-]+@sha256:[a-f0-9]{64}$/,
      );
      const v = tool
        .withEnvVariable("DOCKER_CONFIG", "/home/nonroot/.docker")
        .withMountedSecret(
          "/home/nonroot/.docker/config.json",
          dag.setSecret("fixture-registry", fs.readFileSync(config, "utf8")),
          { owner: "65532:65532", mode: 0o400 },
        )
        .withFile(
          "/keys/cosign.pub",
          dag.host().file(path.join(dir, "cosign.pub")),
        );
      const opts = [
        "--new-bundle-format=false",
        "--key",
        "/keys/cosign.pub",
        "--insecure-ignore-tlog",
      ];
      const signed = await v
        .withExec(["/ko-app/cosign", "verify", ...opts, arg], exec)
        .stdout();
      const subject = arg.split("@")[1];
      assert(
        JSON.parse(signed).some(
          (x) => x.critical.image["docker-manifest-digest"] === subject,
        ),
      );
      const claims = [];
      for (const type of ["spdxjson", "slsaprovenance1"]) {
        const stream = await v
          .withExec(
            [
              "/ko-app/cosign",
              "verify-attestation",
              ...opts,
              "--type",
              type,
              arg,
            ],
            exec,
          )
          .stdout();
        const records = stream
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
          .flat();
        assert.equal(records.length, 1);
        claims.push(records[0].payload);
      }
      console.log(JSON.stringify(claims));
    }
  });
}
