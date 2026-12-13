// Phase 3 transport control, not a Docker engine or a released CLI option.
// Default: recording socket. Real API tests require an explicit operator argument.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import { registerHooks } from "node:module";
import path from "node:path";
import { fixture, managed } from "./lib/rush-entrypoint-fixture.mjs";
import { fingerprint } from "./lib/rush-consumer-fixture.mjs";

registerHooks({
  resolve(name, ctx, next) {
    return name === "@dagger.io/dagger"
      ? {
          url: new URL("../../clients/dagger/core.js", import.meta.url).href,
          shortCircuit: true,
        }
      : next(name, ctx);
  },
});
const { connection, dag } = await import("../../clients/dagger/core.js");
const { prepareRushContainer, installRush } =
  await import("../../src/rush/container.ts");
const { buildRushLifecycleSteps } =
  await import("../../src/rush/rush-command-plan.ts");

const projected = "/tmp/rd-test-api.sock";
const prerequisite =
  "The selected test profile requires an explicitly supplied OCI endpoint. No test engine socket was supplied.";
const args = process.argv.slice(2);
const real = args.length === 2 && args[0] === "--test-engine-socket";
assert.ok(
  !args.length ||
    (real && path.isAbsolute(args[1]) && fs.statSync(args[1]).isSocket()),
  "expected no arguments or --test-engine-socket /absolute/path",
);
const nonce = randomUUID();
const f = fixture();
let before;
let checkpoint = "fixture";
const sourceSocket = real ? args[1] : path.join(f.scratch, "ping.sock");
// Non-secret stand-ins on the CLI host only. Do not copy them onto the
// project container. The selected pytest must reject a future env leak.
const releaseEnv = [
  "RD_OCI_GHCR_TOKEN",
  "RD_OCI_COSIGN_PRIVATE_KEY",
  "RD_OCI_COSIGN_PASSWORD",
];
if (real)
  for (const key of releaseEnv) process.env[key] = "synthetic-" + nonce;
const calls = [];
const server = http.createServer((req, res) => {
  calls.push(req.method + " " + req.url);
  if (req.method !== "GET" || req.url !== "/_ping") {
    res.writeHead(404);
    res.end();
    return;
  }
  res.end(nonce);
});
const probe = `import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
const stage=process.argv[2], sock=${JSON.stringify(projected)};
assert.equal(process.getuid(),1001); assert.equal(process.getgid(),1002);
const ping=()=>new Promise((resolve,reject)=>{
 const req=http.get({socketPath:sock,path:'/_ping'},res=>{
   let body='';res.on('data',s=>body+=s);res.on('end',()=>resolve(body));
 }); req.setTimeout(3000,()=>req.destroy(new Error('timeout')));req.on('error',reject);
});
if (stage==='test'){
 assert.equal(process.env.DOCKER_HOST,'unix://'+sock);
 assert.equal((await ping()).trim(), ${real} ? 'OK' : process.env.RD_SOCKET_NONCE);
 if (process.env.RD_FORCE_REFUSAL==='1'){
   fs.writeFileSync('.socket-refused','after-ping'); process.exit(23);
 }
}else{
 assert.equal(process.env.DOCKER_HOST,undefined);
 await assert.rejects(ping(),{code:'ENOENT'});
}
fs.writeFileSync('.socket-'+stage,stage);
`;
try {
  if (!real) {
    server.listen(sourceSocket);
    await once(server, "listening");
    fs.chmodSync(sourceSocket, 0o600);
  }
  const file = "apps/" + managed + "/package.json";
  const pkg = JSON.parse(fs.readFileSync(path.join(f.repo, file)));
  for (const key of ["build", "lint", "test", "verify"])
    pkg.scripts[key] += " && node ../../ci/socket-control.mjs " + key;
  if (real) {
    f.write(
      "ci/test_explicit_sdk.py",
      `import os
import re
import subprocess
from pathlib import Path

def test_real_oci_sdk():
    assert (os.getuid(), os.getgid()) == (1001, 1002)
    assert all(key not in os.environ for key in ${JSON.stringify(releaseEnv)})
    assert os.environ["DOCKER_HOST"] == "unix:///tmp/rd-test-api.sock"
    try:
        p = subprocess.run(["/usr/bin/python3", "-I", "/workspace/ci/managed-test-oci-probe.py"],
                           capture_output=True, timeout=300)
    except subprocess.TimeoutExpired:
        Path(".sdk-diagnostic").write_text("RD_PHASE3_OCI_REFUSED:overall-timeout")
        raise AssertionError("SDK probe timed out") from None
    if b"RD_PHASE3_OCI_COMPONENTS_OK" in p.stdout.splitlines():
        Path(".sdk-components").write_text("COMPONENTS_OK")
    if p.returncode or b"RD_PHASE3_OCI_SDK_OK" not in p.stdout.splitlines():
        reasons = re.findall(rb"^RD_PHASE3_OCI_[A-Z_]+(?::[a-z0-9-]+)?$", p.stderr, re.M)
        Path(".sdk-diagnostic").write_bytes(b" ".join(reasons) or b"NO_RECEIPT")
        raise AssertionError("SDK probe failed")
    Path(".sdk-receipt").write_text("SDK_OK")
`,
    );
    pkg.scripts.test +=
      " && /usr/bin/python3 -m pytest -q ../../ci/test_explicit_sdk.py";
  }
  f.write(file, JSON.stringify(pkg));
  f.write("ci/socket-control.mjs", probe);
  f.commit();
  before = fingerprint(f.repo);
  await connection(async () => {
    assert.equal(
      await dag.version(),
      process.env.RD_PHASE3_EXPECT_ENGINE ?? "v1.0.0-beta.32+1a5c6d85",
    );
    let builds = 0;
    // Narrow prototype for the selected, authorized OCI profile only.
    async function selected(socket) {
      if (!socket) throw new Error(prerequisite);
      builds++;
      checkpoint = "rush-toolchain";
      let prepared = await prepareRushContainer(dag.host().directory(f.repo));
      if (real)
        prepared = prepared
          .withUser("0:0")
          .withWorkdir("/")
          .withExec([
            "sh",
            "-ec",
            "apt-get update -qq && apt-get install -y --no-install-recommends python3-docker python3-pytest",
          ])
          .withUser("1001:1002")
          .withWorkdir("/workspace");
      const base = installRush(prepared).withEnvVariable(
        "RD_SOCKET_NONCE",
        nonce,
      );
      const [build, lint, test, verify] = buildRushLifecycleSteps([managed]);
      const run = (c, s) =>
        c.withExec([s.command, ...s.args], { expand: false });
      checkpoint = "build-and-lint";
      const pre = await run(run(base, build), lint).sync();
      const check = async (c, stage) =>
        assert.equal(
          await c.file("apps/" + managed + "/.socket-" + stage).contents(),
          stage,
        );
      await check(pre, "build");
      await check(pre, "lint");
      let bound = pre
        .withUnixSocket(projected, socket, { owner: "1001:1002" })
        .withEnvVariable("DOCKER_HOST", "unix://" + projected);
      if (real) {
        bound = bound.withNewFile(
          "/workspace/ci/managed-test-oci-probe.py",
          fs.readFileSync(
            new URL("./lib/managed-test-oci-probe.py", import.meta.url),
            "utf8",
          ),
        );
        const execute = async (c) =>
          c
            .withExec(
              [
                "sh",
                "-c",
                'umask 077; exec "$@" >/tmp/rd-rush 2>&1',
                "test",
                test.command,
                ...test.args,
              ],
              { expect: "ANY" },
            )
            .sync();
        // Independent, expected refusal after a real ping. Never continue the
        // refused branch into Verify. Prove the unbound sibling separately.
        checkpoint = "expected-test-refusal";
        const refused = await execute(
          bound.withEnvVariable("RD_FORCE_REFUSAL", "1"),
        );
        assert.ok((await refused.exitCode()) > 0);
        assert.equal(
          await refused.file("apps/" + managed + "/.socket-refused").contents(),
          "after-ping",
        );
        checkpoint = "verify-sibling";
        await check(run(pre, verify), "verify");
        checkpoint = "sdk-test";
        const result = await execute(bound);
        if ((await result.exitCode()) !== 0) {
          let reason = "NO_DIAGNOSTIC";
          try {
            const d = await result
              .file("apps/" + managed + "/.sdk-diagnostic")
              .contents();
            if (/^(?:NO_RECEIPT|RD_PHASE3_OCI_[A-Z_:a-z0-9 -]{1,140})$/.test(d))
              reason = d;
          } catch {
            /* Raw Rush/SDK output stays in the test branch. */
          }
          let components = false;
          try {
            components =
              (await result
                .file("apps/" + managed + "/.sdk-components")
                .contents()) === "COMPONENTS_OK";
          } catch {
            /* A partial suite is not a completed component suite. */
          }
          console.error(
            "Synthetic real API control:",
            reason,
            "component receipt:",
            components,
          );
          throw new Error("SDK test failed");
        }
        await check(result, "test");
        assert.equal(
          await result.file("apps/" + managed + "/.sdk-receipt").contents(),
          "SDK_OK",
        );
      } else {
        await check(run(bound, test), "test");
        assert.deepEqual(calls, ["GET /_ping"]);
        assert.ok(server.listening);
      }
      if (!real) {
        await check(run(pre, verify), "verify");
        assert.ok(server.listening);
        assert.deepEqual(calls, ["GET /_ping"]);
      }
    }
    // Deliberately do not unset the CLI's outer DOCKER_HOST to make this pass.
    await assert.rejects(selected(undefined), { message: prerequisite });
    assert.equal(builds, 0);
    assert.deepEqual(calls, []);
    await selected(dag.host().unixSocket(sourceSocket));
    assert.equal(builds, 1);
  });
  console.log(
    real
      ? "Pinned engine: real Python SDK receipt from selected Rush test; forced post-ping failure refused; build/lint/verify unbound; source unchanged."
      : "Pinned engine: missing input refused before Build; 1001:1002 selected Rush test reached explicit ping socket once; build/lint/verify had no socket. Source unchanged.",
  );
} catch (error) {
  const field = String(error?.message).match(
    /Cannot query field "([_A-Za-z][_0-9A-Za-z]{0,80})" on type "([_A-Za-z][_0-9A-Za-z]{0,80})"/i,
  );
  console.error(
    "Stage-scoped socket control failed:",
    checkpoint,
    ...(field ? ["unknown API field", field[2] + "." + field[1]] : []),
  );
  if (real)
    console.error(
      "Fixture resource label: rush-delivery.phase3.transport=" + nonce,
    );
  process.exitCode = 1;
} finally {
  if (server.listening) await new Promise((resolve) => server.close(resolve));
  try {
    if (before !== undefined && fingerprint(f.repo) !== before) {
      console.error("Synthetic source checkout changed during the probe.");
      process.exitCode = 1;
    }
  } finally {
    f.cleanup();
  }
}
