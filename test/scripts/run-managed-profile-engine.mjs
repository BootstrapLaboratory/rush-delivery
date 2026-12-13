// Exercise the public method, not just the executor. The test-owned socket
// implements only read-only image inspect/ping and a fixture assertion.
import { fixture, root, managed } from "./lib/rush-entrypoint-fixture.mjs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { parse, stringify } from "yaml";
import { requireCandidateHost } from "./lib/candidate-host.mjs";
requireCandidateHost();
const exec = promisify(execFile),
  f = fixture(),
  sock = path.join(f.scratch, "test.sock");
const sha256 = "sha256:" + "1".repeat(64),
  ref = "docker.io/library/alpine@" + sha256;
const images = { tag: "alpine:3.16.3", source: ref.replace("@", ":3.16.3@") };
const seen = new Set();
let fail = false,
  hold;
const server = http.createServer((req, res) => {
  if (req.url === "/_ping") return res.end("OK");
  if (
    req.url === "/images/" + encodeURIComponent(images.tag) + "/json" ||
    req.url === "/images/" + encodeURIComponent(ref) + "/json"
  )
    return res.end(
      JSON.stringify({
        Id: sha256,
        RepoDigests: [ref],
        Architecture: "amd64",
        Os: "linux",
      }),
    );
  if (req.url.startsWith("/test/")) {
    seen.add(req.url);
    if (hold) {
      hold();
      return;
    }
    res.statusCode = fail ? 503 : 200;
    return res.end();
  }
  res.statusCode = 404;
  res.end();
});
try {
  await new Promise((resolve) => server.listen(sock, resolve));
  const pkgPath = "apps/" + managed + "/package.json",
    pkg = JSON.parse(fs.readFileSync(path.join(f.repo, pkgPath)));
  f.write(
    "apps/" + managed + "/gate.cjs",
    `const assert=require("node:assert/strict"),fs=require("fs"),http=require("http"),net=require("net");
(async()=>{if(process.argv[2]==="test"){
 assert.equal(process.env.PUBLIC_LABEL,undefined);assert.equal(process.getuid(),1001);
 const url=new URL(process.env.REDIS_URL); await new Promise((ok,no)=>{const s=net.connect(+url.port,url.hostname,()=>s.write("PING\\r\\n"));s.on("data",b=>{s.destroy();b.toString().startsWith("+PONG")?ok():no(Error())});s.on("error",no)});
 fs.writeFileSync("test-only","private");await new Promise((ok,no)=>http.get({socketPath:process.env.DOCKER_HOST.slice(7),path:"/test/"+process.env.RD_TEST_INVOCATION},r=>r.statusCode===200?ok():no(Error())).on("error",no));
 }else{assert.equal(process.env.PUBLIC_LABEL,"synthetic");assert.equal(process.env.REDIS_URL,undefined); assert.equal(process.env.DOCKER_HOST,undefined);assert(!fs.existsSync("test-only"))}
 })().catch(()=>process.exit(1));`,
  );
  for (const stage of ["lint", "test", "verify"])
    pkg.scripts[stage] += " && node gate.cjs " + stage;
  f.write(pkgPath, JSON.stringify(pkg));
  const meta = ".dagger/package/targets/" + managed + ".yaml";
  f.write(
    meta,
    fs.readFileSync(path.join(f.repo, meta), "utf8") +
      "\nbuild:\n  map_env: { PUBLIC_LABEL: PRIVATE_SOURCE }\n  dry_run_defaults: { PRIVATE_SOURCE: synthetic }\n",
  );
  f.write(
    ".dagger/test-services/rush.yaml",
    stringify({
      version: "rush-delivery-test-services/v1",
      profiles: {
        integration: {
          platform: "linux/amd64",
          when_any_managed_root: [managed],
          generate_passwords: ["app"],
          services: {
            cache: {
              image:
                "docker.io/library/redis:7-bookworm@sha256:6b645a37f49b0546582468706b32e71a8b7fbb5ba4583d0f9e27a8004716b738",
              secret_env: { FIXTURE_PASSWORD: "app" },
              port: 6379,
              ready: {
                argv: ["redis-cli", "--raw", "ping"],
                stdout_equals: "PONG",
                timeout_seconds: 120,
              },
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
          docker_engine: { preload: [images] },
        },
      },
    }),
  );
  let sha = f.commit();
  const canary = "PRIVATE_SYNTHETIC_PROBE_OUTPUT_4F77";
  async function run(out, flags, expected, signal, trace = false) {
    const ws = path.join(f.scratch, "ws-" + out);
    fs.mkdirSync(ws);
    f.cmd("git", ["init", "-q", ws]);
    const dest = path.join(f.scratch, out);
    try {
      await exec(
        "dagger",
        [
          "-W",
          ws,
          ...(trace ? ["--progress=plain", "-vv"] : ["--silent"]),
          "-m",
          root,
          "call",
          "build-and-package-deploy-targets",
          "--repo=" + f.repo,
          "--ci-plan-file=" + path.join(f.repo, "ci/oci-plan.json"),
          "--git-sha=" + sha,
          "--dry-run=true",
          "--application-image-provider=off",
          ...flags,
          "export",
          "--path=" + dest,
        ],
        {
          cwd: f.scratch,
          signal,
          killSignal: "SIGKILL",
          timeout: 480000,
          maxBuffer: 2 ** 20,
        },
      );
    } catch (e) {
      if (signal?.aborted && e.name === "AbortError") {
        assert(!fs.existsSync(dest));
        return;
      }
      if (trace)
        assert(
          !(String(e.stdout) + String(e.stderr)).includes(canary),
          "private canary in CLI trace",
        );
      if (expected && e.stderr.includes(expected)) {
        assert(!fs.existsSync(dest));
        return;
      }
      throw Error(
        "unexpected gate outcome " +
          out +
          " " +
          (e.stderr.match(/Managed test gate failed: [a-z;-]+\./i)?.[0] ??
            "unknown"),
      );
    }
    assert(!expected);
    const manifest = JSON.parse(
      fs.readFileSync(path.join(dest, ".dagger/runtime/package-manifest.json")),
    );
    assert.deepEqual(Object.keys(manifest.artifacts), [managed]);
    assert.equal(manifest.artifacts[managed].status, "planned");
    assert.equal(manifest.artifacts[managed].source_revision, sha);
  }
  async function checkInvalidYaml() {
    const profileFile = ".dagger/test-services/rush.yaml";
    f.write(profileFile, "invalid: [" + canary);
    sha = f.commit();
    await run("invalid-yaml", [], "rush.yaml: invalid-yaml", undefined, true);
    console.log("Invalid metadata: clean progress trace and no package.");
  }
  if (process.argv[2] === "--invalid-only") await checkInvalidYaml();
  else {
    assert.equal(process.argv.length, 2);
    await run("forbidden", [], "test-services-not-authorized");
    await run(
      "missing",
      ["--allow-test-services=true"],
      "No test engine socket was supplied",
    );
    const flags = [
      "--allow-test-services=true",
      "--test-engine-socket=" + sock,
    ];
    const original = fs.readFileSync(path.join(f.repo, meta), "utf8");
    for (const [i, reserved] of [
      "DOCKER_HOST",
      "RD_TEST_INVOCATION",
      "REDIS_URL",
    ].entries()) {
      f.write(meta, original.replace("PUBLIC_LABEL:", reserved + ":"));
      sha = f.commit();
      await run(
        "collision-" + i,
        flags,
        "conflicts with a selected environment projection",
      );
      assert.equal(seen.size, 0);
    }
    f.write(meta, original);
    sha = f.commit();
    const results = await Promise.allSettled(
      ["first", "second"].map((n) => run(n, flags)),
    );
    for (const r of results) if (r.status === "rejected") throw r.reason;
    assert.equal(seen.size, 2);
    fail = true;
    await run("warm", flags, "Managed test gate failed: rush-test");
    assert.equal(seen.size, 3);
    console.log(
      "Public managed gate: permission, missing socket, concurrent live tests, isolated verify and warm refusal passed.",
    );
    // External observation on an explicitly selected qualification engine only.
    const match = /^container\+docker:\/\/(rd-beta32-[a-z0-9-]+)$/.exec(
      process.env.DAGGER_ENGINE ?? "",
    );
    assert(match && process.env.DAGGER_LEAVE_OLD_ENGINE === "true");
    const redis = async () =>
      (await exec("docker", ["top", match[1], "-eo", "pid,comm"])).stdout
        .split("\n")
        .filter((l) => /\bredis-server\s*$/.test(l))
        .map((l) => l.trim().split(/\s+/)[0]);
    assert.deepEqual(await redis(), []);
    const controller = new AbortController();
    let ready;
    const started = new Promise((resolve) => {
      hold = resolve;
    });
    const cancelled = run("lost", flags, undefined, controller.signal);
    try {
      const timeout = AbortSignal.timeout(180000);
      await Promise.race([
        started,
        cancelled.then(() => {
          throw Error("test did not reach observer");
        }),
        new Promise((_, no) =>
          timeout.addEventListener("abort", () =>
            no(Error("observer timed out")),
          ),
        ),
      ]);
      ready = await redis();
      assert.equal(ready.length, 1);
    } finally {
      controller.abort();
      await cancelled;
      server.closeAllConnections();
    }
    for (let i = 0; i < 60 && (await redis()).includes(ready[0]); i++)
      await new Promise((ok) => setTimeout(ok, 1000));
    assert.deepEqual(await redis(), []);
    console.log(
      "Lost CLI session: observed running fixture Redis removed; no package export.",
    );
    const profileFile = ".dagger/test-services/rush.yaml";
    const spec = parse(fs.readFileSync(path.join(f.repo, profileFile), "utf8"));
    const svc = spec.profiles.integration.services.cache;
    spec.profiles.integration.services.second = {
      image: svc.image,
      port: 6379,
      ready: {
        argv: ["sh", "-c", "echo " + canary + " >&2; exit 1"],
        timeout_seconds: 8,
      },
    };
    f.write(profileFile, stringify(spec));
    sha = f.commit();
    await run(
      "partial",
      flags,
      "Managed test gate failed: service-start (second)",
      undefined,
      true,
    );
    // The failed Dagger session releases remaining process handles as it
    // closes. Inspect the dedicated engine externally with a bounded wait.
    const cleanupDeadline = Date.now() + 15000;
    while ((await redis()).length && Date.now() < cleanupDeadline)
      await new Promise((ok) => setTimeout(ok, 250));
    assert.deepEqual(await redis(), []);
    assert.equal(seen.size, 4);
    console.log(
      "Partial startup: readiness refusal, clean progress trace, no surviving Redis and no package.",
    );
    await checkInvalidYaml();
  }
} finally {
  server.closeAllConnections();
  await new Promise((ok) => server.close(ok));
  f.cleanup();
}
