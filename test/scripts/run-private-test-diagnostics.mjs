// Public method qualification. All secrets are synthetic; never echo child output.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { parse, stringify } from "yaml";
import { startReceiver } from "../../tools/test-diagnostics/receiver.mjs";
import { requireCandidateHost } from "./lib/candidate-host.mjs";
import { root, managed, worker } from "./lib/rush-entrypoint-fixture.mjs";
import {
  prepareConsumer,
  dependency,
  fingerprint,
} from "./lib/rush-consumer-fixture.mjs";
import { checkPublished } from "./lib/test-diagnostics-readback.mjs";
requireCandidateHost();
const f = prepareConsumer("fresh"),
  exec = promisify(execFile),
  secret = () => randomBytes(22).toString("hex");
const release = [secret(), secret(), secret()],
  names = [
    "DEPLOY_TEST_CANARY",
    "RD_OCI_GHCR_TOKEN",
    "RD_OCI_COSIGN_PRIVATE_KEY",
  ];
const sensitive = [...release],
  runs = [],
  receivers = [];
const since = new Date().toISOString();
let mode = "roots";
const tag = "alpine:3.16.3",
  ref = "docker.io/library/alpine@sha256:" + "a".repeat(64);
const observer = http.createServer((req, res) => {
  if (req.url === "/_ping") return res.end("OK");
  if (
    req.url === "/images/" + encodeURIComponent(tag) + "/json" ||
    req.url === "/images/" + encodeURIComponent(ref) + "/json"
  )
    return res.end(
      JSON.stringify({
        Architecture: "amd64",
        Os: "linux",
        Id: "sha256:" + "b".repeat(64),
        RepoDigests: [ref],
      }),
    );
  if (req.method !== "POST" || req.url !== "/observe") {
    res.statusCode = 404;
    return res.end();
  }
  let bytes = "";
  req.on("data", (b) => {
    bytes += b;
  });
  req.on("end", () => {
    const v = JSON.parse(bytes);
    sensitive.push(v.url, new URL(v.url).password, v.marker);
    runs.push(v);
    res.end(mode);
  });
});
const privateRoot = path.join(f.scratch, "private"),
  sock = path.join(f.scratch, "engine.sock");
const read = (p) => fs.readFileSync(path.join(f.repo, p), "utf8");
const checkBytes = (b) => {
  for (const value of sensitive)
    assert(!b.includes(value), "protected bytes escaped");
};
function tree(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) tree(p);
    else if (e.isFile()) checkBytes(fs.readFileSync(p));
    else if (e.isSymbolicLink()) checkBytes(fs.readlinkSync(p));
  }
}
try {
  fs.mkdirSync(privateRoot, { mode: 0o700 });
  observer.listen(sock);
  await once(observer, "listening");
  const rush = JSON.parse(read("rush.json"));
  delete rush.eventHooks;
  f.write("rush.json", JSON.stringify(rush));
  const commands = JSON.parse(read("common/config/rush/command-line.json"));
  commands.commands.find((c) => c.name === "test").enableParallelism = true;
  f.write("common/config/rush/command-line.json", JSON.stringify(commands));
  f.write(
    ".dagger/toolchains/rush.yaml",
    fs.readFileSync(
      path.join(root, "test/fixtures/rush-toolchain-run-as.yaml"),
    ),
  );
  const plan = JSON.parse(read("ci/oci-plan.json"));
  plan.deploy_targets = [managed, worker];
  plan.affected_projects_by_deploy_target[worker] = [worker];
  f.write("ci/oci-plan.json", JSON.stringify(plan));
  const deploy = ".dagger/deploy/targets/" + managed + ".yaml";
  f.write(
    deploy.replace(managed, worker),
    read(deploy).replaceAll(managed, worker),
  );
  f.write(
    ".dagger/deploy/services-mesh.yaml",
    stringify({
      services: {
        [managed]: { deploy_after: [] },
        [worker]: { deploy_after: [] },
      },
    }),
  );
  const meta = ".dagger/package/targets/" + worker + ".yaml";
  f.write(meta, read(meta).replace("delivery: package_only", ""));
  const pg = parse(
    fs.readFileSync(
      path.join(root, "test/fixtures/managed-test-services/rush.yaml"),
      "utf8",
    ),
  ).profiles["managed-integration"];
  f.write(
    ".dagger/test-services/rush.yaml",
    stringify({
      version: "rush-delivery-test-services/v1",
      profiles: {
        probe: {
          platform: "linux/amd64",
          when_any_managed_root: [managed],
          generate_passwords: ["app"],
          services: {
            cache: {
              image: pg.services.cache.image,
              port: 6379,
              secret_env: { APP: "app" },
              ready: {
                argv: [
                  "sh",
                  "-ec",
                  'test -n "$APP" || :; test -z "$DEPLOY_TEST_CANARY$RD_OCI_GHCR_TOKEN$RD_OCI_COSIGN_PRIVATE_KEY"; redis-cli --raw ping',
                ],
                stdout_equals: "PONG",
                timeout_seconds: 120,
              },
              command: [
                "sh",
                "-ec",
                'test -n "$APP"; test -z "$DEPLOY_TEST_CANARY$RD_OCI_GHCR_TOKEN$RD_OCI_COSIGN_PRIVATE_KEY"; exec redis-server --save ""',
              ],
            },
          },
          test_urls: {
            REDIS_URL: {
              service: "cache",
              scheme: "redis",
              password: "app",
              path: "15",
            },
          },
          docker_engine: { preload: [{ tag, source: ref }] },
        },
      },
    }),
  );
  f.write(
    "ci/probe.cjs",
    String.raw`
const assert=require("node:assert/strict"),crypto=require("node:crypto"),fs=require("node:fs"),http=require("node:http"),path=require("node:path");
(async()=>{
 const n=path.basename(process.cwd());
 for(const key of ["DEPLOY_TEST_CANARY","RD_OCI_GHCR_TOKEN","RD_OCI_COSIGN_PRIVATE_KEY"])assert(!process.env[key]);
 assert(!fs.existsSync("/diagnostics.sock"));
 const marks=["dist/private-test-marker",path.join(process.env.HOME,".private-test-marker"),path.join(process.env.HOME,".cache/private-test-marker"),"/tmp/private-test-marker"];
 if(process.argv[2]!=="test"){assert(!process.env.REDIS_URL && !process.env.DOCKER_HOST);for(const p of marks)assert(!fs.existsSync(p));return;}
 const url=process.env.REDIS_URL,marker="private-"+crypto.randomBytes(22).toString("hex");assert(url);
 for(const p of marks){fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,url+marker);}
 const mode=await new Promise((ok,no)=>{const q=http.request({socketPath:process.env.DOCKER_HOST.slice(7),path:"/observe",method:"POST"},r=>{let b="";r.on("data",c=>b+=c);r.on("end",()=>ok(b));});q.on("error",no);q.end(JSON.stringify({name:n,url,marker}));});
 const fail=mode==="dependency"?n==="identity-lib":mode==="roots" && n!=="identity-lib";
 console.log("OUT:"+marker);console.log(url);
 if(fail){console.error("ERR:"+marker);process.exitCode=23;}
})().catch(()=>process.exitCode=1);
`,
  );
  for (const p of [managed, worker, dependency]) {
    const file = "apps/" + p + "/package.json",
      pkg = JSON.parse(read(file));
    for (const s of ["build", "lint", "verify"])
      pkg.scripts[s] =
        (s === "build"
          ? "node scripts/build.mjs"
          : "node scripts/build.mjs --check") +
        " && node ../../ci/probe.cjs " +
        s;
    pkg.scripts.test = "node ../../ci/probe.cjs test";
    f.write(file, JSON.stringify(pkg));
  }
  const envFile = path.join(f.scratch, "release.env");
  fs.writeFileSync(
    envFile,
    names.map((n, i) => n + "=" + release[i]).join("\n") + "\n",
    { mode: 0o600 },
  );
  const sha = f.commit(),
    before = fingerprint(f.repo);
  const ws = path.join(f.scratch, "ws");
  fs.mkdirSync(ws);
  f.cmd("git", ["init", "-q", ws]);
  async function call(
    id,
    expected,
    { sink = true, broken = false, same = false } = {},
  ) {
    const observed = runs.length;
    const dest = path.join(f.scratch, "out-" + id),
      r = sink ? startReceiver(f.repo, privateRoot) : undefined;
    if (r) {
      receivers.push(r);
      r.server.listen(r.socket);
      await once(r.server, "listening");
    }
    let refusedRequests = 0;
    const bad = broken
      ? http.createServer((req, res) => {
          refusedRequests++;
          req.resume();
          res.writeHead(500);
          res.end("never-print-response");
        })
      : null;
    const badPath = path.join(f.scratch, "bad.sock");
    if (bad) {
      bad.listen(badPath);
      await once(bad, "listening");
    }
    try {
      let output,
        rc = 0;
      try {
        output = await exec(
          "dagger",
          [
            "-W",
            ws,
            "-m",
            root,
            "--progress=plain",
            "-vv",
            "call",
            "build-and-package-deploy-targets",
            "--repo=" + f.repo,
            "--ci-plan-file=" + path.join(f.repo, "ci/oci-plan.json"),
            "--git-sha=" + sha,
            "--dry-run=true",
            "--application-image-provider=off",
            "--deploy-env-file=" + envFile,
            "--allow-test-services=true",
            "--test-engine-socket=" + sock,
            ...(same ? ["--test-diagnostics-socket=" + sock] : []),
            ...(r || bad
              ? ["--test-diagnostics-socket=" + (bad ? badPath : r.socket)]
              : []),
            "export",
            "--path=" + dest,
          ],
          { cwd: f.scratch, maxBuffer: 16 * 1024 * 1024, timeout: 480000 },
        );
      } catch (e) {
        rc = e.code;
        output = e;
      }
      const trace = String(output.stdout) + String(output.stderr);
      checkBytes(trace);
      if (rc !== 0) {
        const stage = [
          "service-prepare",
          "service-start",
          "engine-readiness",
          "rush-test",
          "prepare",
          "service-cleanup",
        ].find((s) => trace.includes("Managed test gate failed: " + s));
        console.log(
          "Controlled failure " +
            id +
            ": stage=" +
            (stage ?? "other") +
            ", project observations=" +
            (runs.length - observed) +
            ", sink requests refused=" +
            refusedRequests +
            ", reported diagnostics refusal=" +
            trace.includes("diagnostics-unavailable"),
        );
      }
      assert(!trace.includes("never-print-response"));
      if (same) {
        assert(
          rc !== 0 &&
            trace.includes(
              "Private test diagnostics require a separate operator socket.",
            ) &&
            !fs.existsSync(dest),
        );
      } else if (expected) {
        assert(
          rc !== 0 && !fs.existsSync(dest),
          "failed call exported a workspace",
        );
        assert(
          trace.includes("Managed test gate failed: rush-test"),
          "missing primary test refusal",
        );
        const reported =
          /Managed test gate failed: rush-test \(test: ([^()\r\n]+)\)/.exec(
            trace,
          );
        assert.deepEqual(
          reported?.[1].split(", ").sort(),
          [...expected].sort(),
          "wrong public package summary",
        );
        if (broken)
          assert.equal(
            refusedRequests,
            1,
            "failure did not reach private receiver",
          );
        assert.equal(
          trace.includes("diagnostics-unavailable"),
          broken,
          "unexpected sink result",
        );
        if (r && !broken) {
          const entries = fs.readdirSync(r.dir);
          assert.equal(entries.length, 1, "missing private receipt");
          const b = JSON.parse(fs.readFileSync(path.join(r.dir, entries[0])));
          assert.deepEqual(
            b.packages.map((p) => p.name).sort(),
            [...expected].sort(),
          );
          for (const p of b.packages) {
            const v = runs.findLast((x) => x.name === p.name);
            const full = Buffer.from(p.combined.base64, "base64"),
              err = Buffer.from(p.stderr.base64, "base64");
            assert(
              full.includes("OUT:" + v.marker) &&
                full.includes("ERR:" + v.marker) &&
                err.includes("ERR:" + v.marker) &&
                !err.includes("OUT:" + v.marker),
            );
            for (const token of release)
              assert(!full.includes(token) && !err.includes(token));
          }
        }
      } else {
        assert.equal(rc, 0, "successful gate did not export");
        assert.equal(fs.readdirSync(r.dir).length, 0);
        tree(dest);
        const manifest = JSON.parse(
          fs.readFileSync(
            path.join(dest, ".dagger/runtime/package-manifest.json"),
          ),
        );
        assert.equal(manifest.artifacts[managed].source_revision, sha);
      }
      assert.equal(fingerprint(f.repo), before);
      // This engine belongs to the synthetic qualification; do not read a
      // shared engine's logs or rethrow an exception containing its output.
      const engine = process.env.DAGGER_ENGINE.slice(
        "container+docker://".length,
      );
      const logs = await exec("docker", ["logs", "--since", since, engine], {
        maxBuffer: 32 << 20,
        timeout: 20000,
      }).catch(() => {
        throw Error("Candidate engine log check unavailable");
      });
      checkBytes(logs.stdout);
      checkBytes(logs.stderr);
      console.log("Passed private diagnostics control: " + id);
      return dest;
    } finally {
      if (bad) {
        bad.closeAllConnections();
        await new Promise((ok) => bad.close(ok));
      }
      if (r) {
        r.close();
        receivers.pop();
      }
    }
  }
  const only = process.argv[2];
  assert(!only || ["--refusal-only", "--readback-only"].includes(only));
  if (only === "--refusal-only") {
    mode = "dependency";
    await call("sink-refusal", [dependency], { sink: false, broken: true });
  } else if (only !== "--readback-only") {
    await call("same-socket", null, { sink: false, same: true });
    await call("parallel", [managed, worker]);
    mode = "dependency";
    await call("dependency", [dependency]);
    await call("no-sink", [dependency], { sink: false });
    await call("sink-refusal", [dependency], { sink: false, broken: true });
  }
  if (only !== "--refusal-only") {
    mode = "pass";
    const dest = await call("pass", null);
    await checkPublished(f, dest, sensitive);
  }
} finally {
  for (const r of receivers) r.close();
  observer.closeAllConnections();
  await new Promise((ok) => observer.close(ok));
  f.cleanup();
}
