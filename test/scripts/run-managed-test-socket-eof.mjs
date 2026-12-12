// Phase 3 regression: a tiny ordinary stream, no Docker API or host daemon socket.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmdirSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connection, dag } from "../../clients/dagger/core.js";

// Keep the writer open until the server finishes sending; no length prefix.
// Both clients run the identical probe, including its bounded inactivity wait.
async function observe(net, path) {
  return new Promise((resolve) => {
    let bytes = "";
    const client = net.connect(path);
    const finish = (result) => {
      client.destroy();
      resolve(result);
    };
    client.once("connect", () => client.write("ready"));
    client.on("data", (chunk) => {
      bytes += chunk;
    });
    client.once("end", () =>
      finish(bytes === "fixed-marker" ? "bytes-and-eof" : "bad-bytes"),
    );
    client.once("error", () => finish("client-error"));
    client.setTimeout(3000, () =>
      finish(bytes === "fixed-marker" ? "bytes-without-eof" : "timeout"),
    );
  });
}

const dir = mkdtempSync(join(tmpdir(), "rd-synthetic-eof-"));
const path = join(dir, "marker.sock");
const sockets = new Set();
const server = net.createServer((socket) => {
  sockets.add(socket);
  socket.once("close", () => sockets.delete(socket));
  socket.on("error", () => {});
  socket.once("data", () => socket.end("fixed-marker"));
});
try {
  server.listen(path);
  await once(server, "listening");
  assert.equal(await observe(net, path), "bytes-and-eof");
  await connection(async () => {
    assert.equal(
      await dag.version(),
      process.env.RD_PHASE3_EXPECT_ENGINE ?? "v1.0.0-beta.32+1a5c6d85",
    );
    const target = "/tmp/marker.sock";
    const script = `(${observe.toString()})(require('node:net'), process.argv[1]).then(console.log)`;
    const result = await dag
      .container()
      .from("node:24-bookworm-slim")
      .withUnixSocket(target, dag.host().unixSocket(path), {
        owner: "1001:1002",
      })
      .withUser("1001:1002")
      .withEnvVariable("RD_EOF_RUN", randomUUID())
      .withExec(["node", "-e", script, target])
      .stdout();
    console.log("Direct: bytes-and-eof. Projected:", result.trim());
    assert.equal(result.trim(), "bytes-and-eof");
  });
} finally {
  for (const socket of sockets) socket.destroy();
  await new Promise((resolve) => server.close(resolve));
  rmdirSync(dir);
}
