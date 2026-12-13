// Trusted local only. No external publication, no implicit test socket.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import http from "node:http";
import { parse, stringify } from "yaml";
import { createFixture, roots } from "./lib/managed-acceptance-fixture.mjs";
import { requireCandidateHost } from "./lib/candidate-host.mjs";
import { fingerprint } from "./lib/rush-consumer-fixture.mjs";
import { root } from "./lib/rush-entrypoint-fixture.mjs";
import { startReceiver } from "../../tools/test-diagnostics/receiver.mjs";
import { localRegistry } from "./lib/managed-acceptance-live.mjs";
import { parsePackageManifest } from "../../src/stages/package-stage/package-manifest.ts";

requireCandidateHost();
const argv = process.argv.slice(2);
assert(argv.length === 2 || argv.length === 3);
assert.equal(argv[0], "--test-engine-socket");
const socket = argv[1],
  mode = argv[2] ?? "matrix";
assert(
  ["matrix", "smoke", "live", "legacy-controls"].includes(mode) &&
    path.isAbsolute(socket) &&
    fs.statSync(socket).isSocket(),
);
const exec = promisify(execFile),
  label = randomUUID(),
  f = createFixture(label);
const engine = process.env.DAGGER_ENGINE.slice("container+docker://".length);
const cliEnv = { ...process.env };
delete cliEnv.GITHUB_REF;
delete cliEnv.GITHUB_SHA;
const workspace = path.join(f.scratch, "workflow"),
  privateRoot = path.join(f.scratch, "private"),
  ambient = path.join(f.scratch, "ambient.sock");
let calls = 0;
const ambientServer = http.createServer((_, res) => {
  calls++;
  res.writeHead(500).end();
});
const limited = {
  env: cliEnv,
  cwd: f.repo,
  maxBuffer: 32 << 20,
  timeout: 600000,
  killSignal: "SIGKILL",
};
const moduleRef = process.env.RD_PHASE6_MODULE ?? root;
if (moduleRef !== root)
  assert(
    /^github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._/-]+@[0-9a-f]{40}$/.test(
      moduleRef,
    ),
    "Use an exact reviewed Git module SHA",
  );
const SAFE_PREREQUISITE =
  "The selected test profile requires an explicitly supplied OCI endpoint. No test engine socket was supplied.";
function stage(t) {
  const preparation =
    /failed during (Syft SBOM generation|Grype scan execution|SPDX SBOM validation)/.exec(
      t,
    );
  if (preparation) return preparation[1];
  if (
    /Vulnerability gate|scan policy/i.test(t) &&
    t.includes("Package deploy artifacts")
  )
    return "scan-policy";
  if (t.includes("failed during registry publication"))
    return "registry-publication";
  if (t.includes("failed during Cosign")) return "cosign";
  return (
    [
      "service-prepare",
      "service-start",
      "engine-readiness",
      "rush-test",
      "prepare",
      "service-cleanup",
    ].find((s) => t.includes("Managed test gate failed: " + s)) ?? "other"
  );
}
const start = performance.now();
const results = {};
let receipt, liveFixture;
const verdict = (id, began) => {
  results[id] = Math.round((performance.now() - began) / 1000);
  console.log(id + ": passed (" + results[id] + "s)");
};
async function cli(args) {
  return exec(
    "dagger",
    [
      "-W",
      workspace,
      "-m",
      moduleRef,
      "--progress=plain",
      "-vv",
      "call",
      ...args,
    ],
    limited,
  );
}
function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}
function verifyManifest(dest, sha, expected) {
  const manifest = parsePackageManifest(
    fs.readFileSync(
      path.join(dest, ".dagger/runtime/package-manifest.json"),
      "utf8",
    ),
  );
  assert.equal(
    manifest.schema_version,
    expected.length ? "rush-delivery-package-manifest/v2" : undefined,
  );
  assert.deepEqual(
    Object.keys(manifest.artifacts).sort(),
    [...expected].sort(),
  );
  for (const t of expected) {
    const a = manifest.artifacts[t];
    assert.equal(a.kind, "oci_image");
    assert.equal(a.status, "planned");
    assert.equal(a.image, t);
    assert.deepEqual(a.platforms, ["linux/amd64"]);
    assert.equal(a.source_revision, sha);
    assert(
      ["reference", "digest", "repository", "evidence"].every(
        (k) => !Object.hasOwn(a, k),
      ),
    );
  }
  assert(!fs.existsSync(path.join(dest, "ci/rd-phase6-private")));
}
async function dock(route) {
  const response = await new Promise((ok, no) => {
    const req = http.get(
      { socketPath: socket, path: route, signal: AbortSignal.timeout(10000) },
      (res) => {
        let b = "";
        res.on("error", no);
        res.on("data", (c) => {
          b += c;
          if (b.length > 2 ** 20) req.destroy(Error());
        });
        res.on("end", () =>
          res.statusCode === 200
            ? ok(JSON.parse(b))
            : no(Error("inventory HTTP status")),
        );
      },
    );
    req.on("error", no);
  });
  return response;
}
async function cleanup() {
  const filters = encodeURIComponent(
    JSON.stringify({ label: ["rush-delivery.phase3.transport=" + label] }),
  );
  const inventory = await Promise.all([
    dock("/containers/json?all=1&filters=" + filters),
    dock("/networks?filters=" + filters),
    dock("/volumes?filters=" + filters),
  ]);
  assert.equal(inventory[0].length, 0);
  assert.equal(inventory[1].length, 0);
  assert.equal((inventory[2].Volumes ?? []).length, 0);
  const { stdout } = await exec("docker", ["top", engine, "-eo", "comm"], {
    timeout: 10000,
  });
  assert(
    !/^(?:redis-server|postgres)\s*$/m.test(stdout),
    "framework-owned service still running",
  );
}
async function run(
  id,
  {
    plan = "managed",
    expected = roots,
    deny,
    marker,
    enable = true,
    withSocket = true,
    legacy = false,
    fx = f,
    live,
    entry = "build-and-package-deploy-targets",
  } = {},
) {
  const began = performance.now(),
    dest = path.join(f.scratch, "out-" + id),
    sha = fx.git("rev-parse", "HEAD");
  assert.equal(
    fx.git("status", "--porcelain"),
    "",
    "fixture checkout not clean",
  );
  const fingerprintBefore = fingerprint(fx.repo);
  let receiver,
    trace = "";
  try {
    if (marker || process.env.RD_PHASE6_DEBUG === "1") {
      receiver = startReceiver(fx.repo, privateRoot);
      receipt = receiver;
      receiver.server.listen(receiver.socket);
      await once(receiver.server, "listening");
    }
    const capability =
      entry === "build-and-package-deploy-targets"
        ? [
            ...(enable ? ["--allow-test-services=true"] : []),
            ...(withSocket ? ["--test-engine-socket=" + socket] : []),
            ...(receiver
              ? ["--test-diagnostics-socket=" + receiver.socket]
              : []),
          ]
        : [];
    const flags =
      entry === "build-deploy-targets"
        ? ["--dry-run=true"]
        : live
          ? [
              "--application-image-provider=ghcr",
              "--dry-run=false",
              "--deploy-env-file=" + live.env,
              "--source-repository-url=https://example.invalid/synthetic/managed.git",
            ]
          : ["--application-image-provider=off", "--dry-run=true"];
    try {
      const r = await cli([
        entry,
        "--repo=" + fx.repo,
        "--ci-plan-file=" + path.join(fx.repo, "ci/" + plan + "-plan.json"),
        ...(entry === "build-deploy-targets" ? [] : ["--git-sha=" + sha]),
        ...capability,
        ...flags,
        "export",
        "--path=" + dest,
      ]);
      trace = r.stdout + r.stderr;
      if (deny) throw Error("fixture refusal exported unexpectedly");
    } catch (e) {
      if (!e.stderr) throw e;
      trace = String(e.stdout) + String(e.stderr);
      if (!deny || !trace.includes(deny)) {
        if (receiver && process.env.RD_PHASE6_DEBUG === "1") {
          for (const file of fs.readdirSync(receiver.dir)) {
            const b = readJson(path.join(receiver.dir, file));
            for (const p of b.packages)
              console.error(
                "Fixture failed package: " +
                  p.name +
                  "; signals: " +
                  (
                    Buffer.from(p.combined.base64 ?? "", "base64")
                      .toString()
                      .match(/RD_PHASE(?:3|6)_[A-Z_]+(?::[a-z0-9-]+)?/g) ?? []
                  ).join(", "),
              );
          }
        }
        throw Error(
          id +
            ": " +
            stage(trace) +
            "; expected " +
            (deny
              ? deny === SAFE_PREREQUISITE
                ? "prerequisite"
                : "test refusal"
              : "success") +
            "; " +
            (trace.includes("Rush build") ? "entered Build" : "no Build") +
            "; " +
            (trace.includes("Package deploy artifacts")
              ? "entered Package"
              : "no Package"),
        );
      }
      assert(!fs.existsSync(dest));
      assert(
        !trace.includes("Package deploy artifacts") &&
          !trace.includes("cosign-publication") &&
          !trace.includes("Rush command: verify"),
      );
      if (deny === SAFE_PREREQUISITE)
        assert(
          !trace.includes("Rush build") && !trace.includes("service-start"),
        );
    }
    if (marker) {
      assert(!trace.includes(marker), "private marker entered CLI output");
      const files = fs.readdirSync(receiver.dir);
      assert.equal(files.length, 1, "missing private diagnostic");
      const b = readJson(path.join(receiver.dir, files[0]));
      assert(
        b.packages.some((p) =>
          Buffer.from(p.combined.base64 ?? "", "base64").includes(marker),
        ),
        "missing bounded fixture proof",
      );
      if (marker === "RD_PHASE6_COORDINATOR_REFUSED_SKIP")
        for (const name of ["oci-lifecycle", "oci-attached"])
          assert(
            !b.packages.some((p) => p.name === name),
            "pytest producer failed instead of passing its skipped result to the coordinator",
          );
    }
    if (!deny) {
      if (live) await live.verify(dest, sha, expected);
      else if (entry !== "build-deploy-targets")
        verifyManifest(dest, sha, expected);
      else
        assert(
          !fs.existsSync(
            path.join(dest, ".dagger/runtime/package-manifest.json"),
          ),
        );
      if (!legacy) {
        const planned = new Set(expected);
        if (plan === "managed" || plan === "live")
          for (const r of [...roots, "shared-lib"]) planned.add(r);
        for (const s of ["build", "lint", "verify"]) {
          const evidence = path.join(dest, "ci/observed", s);
          assert.deepEqual(
            (fs.existsSync(evidence) ? fs.readdirSync(evidence) : []).sort(),
            [...planned].sort(),
          );
        }
        if (planned.size)
          for (const s of ["pre-install", "post-install"])
            assert(fs.existsSync(path.join(dest, "ci/observed", s, "root")));
      }
    }
    assert.equal(fingerprint(fx.repo), fingerprintBefore);
    assert.equal(calls, 0, "unexpected ambient socket access");
    await cleanup();
    verdict(id, began);
    return dest;
  } finally {
    receiver?.close();
    receipt = undefined;
  }
}
try {
  fs.mkdirSync(workspace);
  fs.mkdirSync(privateRoot, { mode: 0o700 });
  f.cmd("git", ["init", "-q", workspace]);
  const r = await exec("dagger", ["-M", "--silent", "-c", "version"], limited);
  assert.equal(r.stdout.trim(), "v1.0.0-beta.32+1a5c6d85");
  ambientServer.listen(ambient);
  await once(ambientServer, "listening");
  // Keep the user's real DOCKER_HOST for CLI infrastructure. An additional
  // ambient test endpoint variable must have no authority whatsoever.
  cliEnv.TEST_ENGINE_SOCKET = ambient;
  console.log("Managed test fixture: " + f.sha);
  await cli(["validate-metadata-contract", "--repo=" + f.repo]);
  if (mode === "live") {
    liveFixture = localRegistry(f, workspace, engine);
    const liveRoots = [
      roots[0],
      "oci-lifecycle",
      "oci-attached",
      "coordinator",
    ];
    await run("missing-socket-live", {
      deny: SAFE_PREREQUISITE,
      withSocket: false,
      live: liveFixture,
    });
    f.write("ci/fault", "engine-skip\n");
    f.commit();
    await run("skip-live", {
      plan: "live",
      deny: "rush-test (test: coordinator)",
      marker: "RD_PHASE6_COORDINATOR_REFUSED_SKIP",
      live: liveFixture,
    });
    assert.deepEqual(
      liveFixture.inventory(),
      [],
      "failed test changed isolated registry inventory",
    );
    f.write("ci/fault", "none\n");
    f.commit();
    await run("published", {
      plan: "live",
      expected: liveRoots,
      live: liveFixture,
    });
  } else if (mode !== "legacy-controls") {
    await run("missing-socket", { deny: SAFE_PREREQUISITE, withSocket: false });
    await run("full-provider-off");
    if (mode === "matrix") {
      await run("partial-oci", { plan: "partial", expected: ["oci-attached"] });
      await run("warm-provider-off");
      f.write("ci/fault", "engine-skip\n");
      f.commit();
      await run("skip-provider-off", {
        deny: "rush-test (test: coordinator)",
        marker: "RD_PHASE6_COORDINATOR_REFUSED_SKIP",
      });
      f.write("ci/fault", "missing-suite\n");
      f.commit();
      await run("missing-suite", {
        deny: "rush-test (test: coordinator)",
        marker: "RD_PHASE6_MISSING_SUITE",
      });
    }
  }
  if (mode === "matrix" || mode === "legacy-controls") {
    f.write("ci/fault", "none\n");
    const profile = parse(f.read(f.profilePath));
    delete profile.profiles["managed-integration"].docker_engine;
    // A deliberately different plan exercises the DB/Redis profile alone.
    f.write(f.profilePath, stringify(profile));
    const plan = JSON.parse(f.read("ci/managed-plan.json"));
    f.writeJson("ci/services-plan.json", {
      ...plan,
      deploy_targets: roots.slice(0, 4),
    });
    f.commit();
    await run("services-only", {
      plan: "services",
      expected: roots.slice(0, 4),
      withSocket: false,
      legacy: true,
    });
    fs.unlinkSync(path.join(f.repo, "ci/profile-required"));
    f.commit();
    await run("disjoint", {
      plan: "legacy",
      expected: ["unselected"],
      enable: false,
      legacy: true,
    });
    await run("empty", { plan: "empty", expected: [], legacy: true });
    await run("standalone-package", {
      entry: "package-deploy-targets",
      plan: "partial",
      expected: ["oci-attached"],
      legacy: true,
    });
    await run("standalone-build", {
      entry: "build-deploy-targets",
      plan: "partial",
      expected: ["oci-attached"],
    });
  }
  console.log(
    JSON.stringify({
      elapsed_seconds: Math.round((performance.now() - start) / 1000),
      results,
    }),
  );
} catch (e) {
  console.error(
    "Managed acceptance refused: " +
      (e.code === "ERR_ASSERTION" ? e.message : e.message.split("\n")[0]),
  );
  process.exitCode = 1;
} finally {
  receipt?.close();
  liveFixture?.close();
  ambientServer.closeAllConnections();
  if (ambientServer.listening)
    await new Promise((ok) => ambientServer.close(ok));
  f.cleanup();
}
