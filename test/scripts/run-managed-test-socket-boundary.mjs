// Phase 3 transport control, not a Docker engine or a released CLI option.
// The only socket this file imports is the one it creates in fixture scratch.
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
          url: new URL("../../sdk/core.js", import.meta.url).href,
          shortCircuit: true,
        }
      : next(name, ctx);
  },
});
const { connection, dag } = await import("../../sdk/core.js");
const { prepareRushContainer, installRush } =
  await import("../../src/rush/container.ts");
const { buildRushLifecycleSteps } =
  await import("../../src/rush/rush-command-plan.ts");

const projected = "/tmp/rd-test-api.sock";
const prerequisite =
  "The selected test profile requires a dedicated per-run OCI engine. No engine was supplied. The shared host engine is not used.";
const nonce = randomUUID();
const f = fixture();
const sourceSocket = path.join(f.scratch, "ping.sock"); // Outside imported checkout.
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
 assert.equal(await ping(),process.env.RD_SOCKET_NONCE);
}else{
 assert.equal(process.env.DOCKER_HOST,undefined);
 await assert.rejects(ping(),{code:'ENOENT'});
}
fs.writeFileSync('.socket-'+stage,stage);
`;
try {
  server.listen(sourceSocket);
  await once(server, "listening");
  fs.chmodSync(sourceSocket, 0o600);
  const file = "apps/" + managed + "/package.json";
  const pkg = JSON.parse(fs.readFileSync(path.join(f.repo, file)));
  for (const key of ["build", "lint", "test", "verify"])
    pkg.scripts[key] += " && node ../../ci/socket-control.mjs " + key;
  f.write(file, JSON.stringify(pkg));
  f.write("ci/socket-control.mjs", probe);
  f.commit();
  const before = fingerprint(f.repo);
  await connection(async () => {
    assert.equal(await dag.version(), "v0.21.12");
    let builds = 0;
    // Narrow prototype for the selected, authorized OCI profile only.
    async function selected(socket) {
      if (!socket) throw new Error(prerequisite);
      builds++;
      const base = installRush(
        await prepareRushContainer(dag.host().directory(f.repo)),
      ).withEnvVariable("RD_SOCKET_NONCE", nonce);
      const [build, lint, test, verify] = buildRushLifecycleSteps([managed]);
      const run = (c, s) =>
        c.withExec([s.command, ...s.args], { expand: false });
      const pre = await run(run(base, build), lint).sync();
      const check = async (c, stage) =>
        assert.equal(
          await c.file("apps/" + managed + "/.socket-" + stage).contents(),
          stage,
        );
      await check(pre, "build");
      await check(pre, "lint");
      const bound = pre
        .withUnixSocket(projected, socket, { owner: "1001:1002" })
        .withEnvVariable("DOCKER_HOST", "unix://" + projected);
      await check(run(bound, test), "test");
      assert.deepEqual(calls, ["GET /_ping"]);
      assert.ok(server.listening);
      await check(run(pre, verify), "verify");
      assert.ok(server.listening);
      assert.deepEqual(calls, ["GET /_ping"]);
    }
    // Deliberately do not unset the CLI's outer DOCKER_HOST to make this pass.
    await assert.rejects(selected(undefined), { message: prerequisite });
    assert.equal(builds, 0);
    assert.deepEqual(calls, []);
    await selected(dag.host().unixSocket(sourceSocket));
    assert.equal(builds, 1);
  });
  assert.equal(fingerprint(f.repo), before);
  console.log(
    "Pinned engine: missing input refused before Build; 1001:1002 selected Rush test reached explicit ping socket once; build/lint/verify had no socket. Source unchanged.",
  );
} catch {
  console.error("Stage-scoped ping socket control failed.");
  process.exitCode = 1;
} finally {
  if (server.listening) await new Promise((resolve) => server.close(resolve));
  f.cleanup();
}
