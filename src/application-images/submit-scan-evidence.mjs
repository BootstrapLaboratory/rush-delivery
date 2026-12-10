// Executed only in the framework's dedicated helper container. Its only
// inputs are a report file, a validated target, and the caller's Unix socket.
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { request } from "node:http";

try {
  if ((await stat("/report")).size > 64 * 1024 * 1024) throw Error();
  const bytes = await readFile("/report");
  const digest = createHash("sha256").update(bytes).digest("hex");
  await new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath: "/sink.sock",
        method: "PUT",
        path: "/" + process.argv[2],
        headers: { "content-length": bytes.length, "x-report-sha256": digest },
        timeout: 60_000,
      },
      (res) => {
        res.resume();
        res.on("end", () =>
          res.statusCode === 201 && res.headers["x-report-sha256"] === digest
            ? resolve()
            : reject(),
        );
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy());
    req.on("error", reject);
    req.end(bytes);
  });
} catch {
  process.exitCode = 1;
}
