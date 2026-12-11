import { test } from "node:test";
import * as assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { request } from "node:http";
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

test("standalone wrapper separates long durable paths, cleans IPC, preserves exit status and handles signals", async () => {
  const outer = await mkdtemp(path.join(tmpdir(), "rd-wrap-"));
  const store = path.join(outer, "protected reports " + "long".repeat(26));
  const repo = path.join(outer, "checkout");
  await Promise.all([mkdir(store, { mode: 0o700 }), mkdir(repo)]);
  const launcher = fileURLToPath(
    new URL("../github-action/rush-delivery-local", import.meta.url),
  );
  const run = (cmd: string, id: string) =>
    spawn(
      launcher,
      [
        "--with-scan-evidence",
        repo,
        "bash",
        "-c",
        // Publish the readiness marker only after its socket path is complete.
        // Otherwise SIGTERM between open and write can turn dirname("") into ".".
        'test -S "$RUSH_DELIVERY_SCAN_EVIDENCE_SOCKET" || exit 78; printf "%s\\n" "$RUSH_DELIVERY_SCAN_EVIDENCE_SOCKET" >"$1.tmp" && mv -- "$1.tmp" "$1" || exit 79; ' +
          cmd,
        "bash",
        path.join(outer, id),
      ],
      {
        env: { PATH: process.env.PATH, RUSH_DELIVERY_EVIDENCE_ROOT: store },
        stdio: "ignore",
      },
    );
  try {
    const done = run("exit 23", "one"),
      concurrent = run("exit 0", "two");
    const [a, b] = await Promise.all([
      once(done, "exit"),
      once(concurrent, "exit"),
    ]);
    assert.equal(a[0], 23);
    assert.equal(b[0], 0);
    const signals = run("exec sleep 30", "three"),
      exited = once(signals, "exit");
    for (
      let i = 0;
      i < 200 &&
      !(await stat(path.join(outer, "three")).catch(() => undefined));
      i++
    )
      await delay(20);
    signals.kill("SIGTERM");
    assert.equal((await exited)[0], 143);
    const paths = await Promise.all(
      ["one", "two", "three"].map(async (id) =>
        (await readFile(path.join(outer, id), "utf8")).trim(),
      ),
    );
    assert.equal(new Set(paths).size, 3);
    for (const socket of paths) {
      assert.match(socket, /^\/tmp\/rd-ipc\.[A-Za-z0-9]{8}\/sink\.sock$/u);
      assert.ok(!socket.startsWith(store));
      await assert.rejects(stat(path.dirname(socket)), { code: "ENOENT" });
    }
    assert.deepEqual(await readdir(store), []);
  } finally {
    await rm(outer, { recursive: true });
  }
});

test("the private sink handles concurrent targets, verifies bytes, and never overwrites", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "rd-ev-"));
  const socketPath = path.join(dir, "sink.sock");
  const launcher = fileURLToPath(
    new URL("../github-action/rush-delivery-local", import.meta.url),
  );
  const server = spawn(launcher, ["--serve-scan-evidence", dir], {
    stdio: "ignore",
  });
  const exited = once(server, "exit");
  const bytes = Buffer.from('{"id":"private-synthetic"}\n');
  const hash = createHash("sha256").update(bytes).digest("hex");
  function send(name: string, digest = hash) {
    return new Promise<number | undefined>((resolve, reject) => {
      const req = request(
        {
          socketPath,
          method: "PUT",
          path: "/" + name,
          headers: {
            "content-length": bytes.length,
            "x-report-sha256": digest,
          },
        },
        (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode));
        },
      );
      req.on("error", reject);
      req.end(bytes);
    });
  }
  try {
    for (
      let i = 0;
      i < 100 && !(await stat(socketPath).catch(() => undefined));
      i++
    )
      await delay(30);
    assert.deepEqual(await Promise.all([send("a"), send("@b")]), [201, 201]);
    assert.equal(await send("a"), 409);
    assert.equal(await send("bad", "0".repeat(64)), 409);
    assert.equal(await send(".."), 400);
    for (const name of ["a", "@b"]) {
      const file = path.join(dir, name + ".grype.json");
      assert.deepEqual(await readFile(file), bytes);
      assert.equal((await stat(file)).mode & 0o777, 0o600);
    }
    assert.deepEqual((await readdir(dir)).sort(), [
      "@b.grype.json",
      "a.grype.json",
      "sink.sock",
    ]);
  } finally {
    server.kill();
    await exited;
    await rm(dir, { recursive: true });
  }
});
