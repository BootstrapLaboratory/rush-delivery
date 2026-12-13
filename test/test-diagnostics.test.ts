import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { once } from "node:events";
import { createHash, randomUUID } from "node:crypto";
import { request } from "node:http";
import {
  cap,
  maxBody,
  verify,
  safeName,
} from "../src/test-services/diagnostic-protocol.mjs";
const { collect } = await import(
  new URL("../src/test-services/collect-diagnostics.mjs", import.meta.url).href
);
const { startReceiver } = await import(
  new URL("../tools/test-diagnostics/receiver.mjs", import.meta.url).href
);
function temporary() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "rd-diag-unit-"));
}
test("failure scanner drains large/noisy output, emits only inventory indexes; a child signal remains failure", () => {
  const d = temporary();
  try {
    const catalog = path.join(d, "inventory");
    fs.writeFileSync(catalog, JSON.stringify([{ packageName: "@scope/tool" }]));
    const run = (cmd: string) =>
      spawnSync(
        process.execPath,
        ["src/test-services/run-test.cjs", catalog, "-e", cmd],
        { encoding: "utf8", timeout: 5000 },
      );
    const stmt =
      'console.log("x".repeat(4e6)+"private");console.log("--[ FAILURE: @scope/tool ]----[ 0.1 seconds ]--");console.error("--[ FAILURE: forged ]----[ 1s ]--");';
    const r = run(stmt + "process.exitCode=23");
    assert.equal(r.status, 23);
    assert.equal(r.stdout, "[0]");
    assert.equal(r.stderr, "");
    const ok = run(stmt);
    assert.equal(ok.status, 0);
    assert.equal(ok.stdout, "");
    const signal = run('process.kill(process.pid,"SIGTERM")');
    assert.notEqual(signal.status, 0);
    assert.equal(signal.stdout, "[]");
  } finally {
    fs.rmSync(d, { recursive: true });
  }
});
test("opaque log projection: scoped identity, both streams, bounded fresh bytes, no links or traversal", () => {
  const d = temporary();
  try {
    const before = path.join(d, "before"),
      after = path.join(d, "after"),
      folder = "apps/one",
      logDir = path.join(after, folder, "rush-logs");
    fs.mkdirSync(logDir, { recursive: true });
    fs.mkdirSync(path.join(before, folder, "rush-logs"), { recursive: true });
    const project = { packageName: "@scope/pkg", projectFolder: folder },
      run = randomUUID();
    const get = (p = project) =>
      collect(before, after, [p], run, false).packages[0];
    assert.equal(get().combined.state, "missing");
    const file = path.join(logDir, "pkg.test.log"),
      err = path.join(logDir, "pkg.test.error.log");
    fs.writeFileSync(err, Buffer.from([0xff, 0x00]));
    for (const length of [0, cap - 1, cap, cap + 1]) {
      fs.writeFileSync(file, Buffer.alloc(length, 0xfe));
      const p = get();
      assert.equal(p.name, project.packageName);
      assert.equal(p.combined.state, length > cap ? "truncated" : "complete");
      assert.equal(
        Buffer.from(p.combined.base64, "base64").length,
        Math.min(length, cap),
      );
      assert.deepEqual(
        Buffer.from(p.stderr.base64, "base64"),
        Buffer.from([0xff, 0x00]),
      );
    }
    fs.copyFileSync(file, path.join(before, folder, "rush-logs/pkg.test.log"));
    assert.deepEqual(get().combined, { state: "unchanged" });
    fs.unlinkSync(file);
    fs.symlinkSync(err, file);
    assert.deepEqual(get().combined, { state: "unavailable" });
    fs.unlinkSync(file);
    fs.linkSync(err, file);
    assert.deepEqual(get().combined, { state: "unavailable" });
    fs.unlinkSync(file);
    fs.symlinkSync("one", path.join(after, "apps/alias"));
    assert.equal(
      get({ ...project, projectFolder: "apps/alias" }).stderr.state,
      "unavailable",
    );
    for (const bad of ["../apps", "/tmp", ".", "apps//one"])
      assert.equal(
        get({ ...project, projectFolder: bad }).combined.state,
        "unavailable",
      );
    for (const bad of [
      "@a/../x",
      "../../other",
      "name\n",
      "a/b",
      "@s/x\u0000",
      "/abs",
    ])
      assert(!safeName(bad));
  } finally {
    fs.rmSync(d, { recursive: true });
  }
});
test("dedicated private receiver: atomic digest receipt, wrong scope, partial writes and replay", async () => {
  const d = temporary(),
    repo = path.join(d, "repo"),
    store = path.join(d, "store");
  fs.mkdirSync(repo);
  fs.mkdirSync(store, { mode: 0o700 });
  assert.throws(() => startReceiver(repo, repo));
  assert.throws(() => startReceiver(repo, d));
  fs.chmodSync(store, 0o750);
  assert.throws(() => startReceiver(repo, store));
  fs.chmodSync(store, 0o700);
  const r = startReceiver(repo, store),
    run = randomUUID(),
    url = "/v1/rush-test/" + run;
  const body = Buffer.from(
    JSON.stringify({
      version: 1,
      run,
      operation: "test",
      limited: false,
      packages: [
        {
          name: "@scope/pkg",
          combined: { state: "missing" },
          stderr: { state: "complete", base64: "/w==" },
        },
      ],
    }),
  );
  const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
  const send = (b: Buffer, digest = hash(b), route = url, len = b.length) =>
    new Promise<number>((ok, no) => {
      const q = request(
        {
          socketPath: r.socket,
          method: "PUT",
          path: route,
          headers: { "content-length": len, "x-test-sha256": digest },
        },
        (res) => {
          res.resume();
          res.on("end", () => ok(res.statusCode!));
        },
      );
      q.on("error", no);
      q.end(b);
    });
  try {
    r.server.listen(r.socket);
    await once(r.server, "listening");
    assert.equal(fs.statSync(r.dir).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.dirname(r.socket)).mode & 0o777, 0o700);
    assert.equal(await send(body, hash(body), "/scan"), 400);
    assert.equal(await send(body, "0".repeat(64)), 400);
    assert.equal(await send(body, hash(body), url, maxBody + 1), 400);
    assert.equal(
      await send(Buffer.from(body.toString().replace("@scope/pkg", "../bad"))),
      400,
    );
    const abort = request({
      socketPath: r.socket,
      method: "PUT",
      path: url,
      headers: { "content-length": body.length, "x-test-sha256": hash(body) },
    });
    abort.on("error", () => {});
    abort.write(body.subarray(0, 12));
    await new Promise((ok) => setTimeout(ok, 25));
    abort.destroy();
    await new Promise((ok) => setTimeout(ok, 25));
    assert.deepEqual(fs.readdirSync(r.dir), []);
    const dest = path.join(r.dir, run + ".json");
    fs.symlinkSync(path.join(repo, "do-not-create"), dest);
    assert.equal(await send(body), 400);
    assert(!fs.existsSync(path.join(repo, "do-not-create")));
    fs.unlinkSync(dest);
    assert.equal(await send(body), 201);
    assert.equal(await send(body), 409);
    assert.deepEqual(fs.readFileSync(dest), body);
    assert.equal(fs.statSync(dest).mode & 0o777, 0o600);
    assert.deepEqual(fs.readdirSync(r.dir), [run + ".json"]);
    const b = JSON.parse(body.toString());
    assert.throws(() =>
      verify({ ...b, packages: [...b.packages, ...b.packages] }),
    );
    assert.throws(() =>
      verify({ ...b, packages: Array(33).fill(b.packages[0]) }),
    );
  } finally {
    r.close();
    assert(!fs.existsSync(r.socket));
    fs.rmSync(d, { recursive: true });
  }
});
