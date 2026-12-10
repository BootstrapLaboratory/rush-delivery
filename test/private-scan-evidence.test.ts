import { test } from "node:test";
import * as assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { request } from "node:http";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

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
