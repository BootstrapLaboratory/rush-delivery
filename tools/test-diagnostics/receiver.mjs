// Local, one-invocation receiver. No network listener, uploads or credentials.
import fs from "node:fs";
import path from "node:path";
import { createServer } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import {
  uuid,
  verify,
  maxBody,
} from "../../src/test-services/diagnostic-protocol.mjs";

export function startReceiver(checkout, root) {
  for (const p of [checkout, root]) {
    if (
      !path.isAbsolute(p) ||
      fs.realpathSync(p) !== p ||
      !fs.statSync(p).isDirectory()
    )
      throw Error();
  }
  const contains = (a, b) =>
    a === b || b.startsWith(a.endsWith("/") ? a : a + "/");
  const st = fs.lstatSync(root);
  if (
    contains(checkout, root) ||
    contains(root, checkout) ||
    st.uid !== process.getuid() ||
    (st.mode & 0o777) !== 0o700
  )
    throw Error();
  // Refuse renameable ancestors except a sticky shared temp directory.
  for (let p = path.dirname(root); ; p = path.dirname(p)) {
    const parent = fs.lstatSync(p);
    if (
      ![0, process.getuid()].includes(parent.uid) ||
      (parent.mode & 0o022 && !(parent.mode & 0o1000))
    )
      throw Error();
    if (p === path.dirname(p)) break;
  }
  const dir = fs.mkdtempSync(path.join(root, "run-"));
  const ipc = fs.mkdtempSync("/tmp/rd-test-ipc-");
  const socket = path.join(ipc, "sink.sock");
  let busy = false,
    accepted = false,
    closed = false;
  const server = createServer(
    { maxHeaderSize: 4096, requestTimeout: 12000 },
    async (req, res) => {
      const reject = (code) => {
        res.writeHead(code, { connection: "close" });
        res.end();
      };
      const run = req.url?.slice("/v1/rush-test/".length);
      if (
        req.method !== "PUT" ||
        req.url !== "/v1/rush-test/" + run ||
        !uuid(run)
      )
        return reject(400);
      if (accepted || busy) return reject(409);
      const length = Number(req.headers["content-length"]),
        hash = req.headers["x-test-sha256"];
      if (
        !Number.isSafeInteger(length) ||
        length < 1 ||
        length > maxBody ||
        typeof hash !== "string" ||
        !/^[a-f0-9]{64}$/.test(hash)
      )
        return reject(400);
      busy = true;
      const timer = setTimeout(() => req.destroy(), 12000);
      let temp;
      try {
        const chunks = [];
        let bytes = 0;
        for await (const c of req) {
          bytes += c.length;
          if (bytes > length) throw Error();
          chunks.push(c);
        }
        const body = Buffer.concat(chunks);
        if (
          bytes !== length ||
          createHash("sha256").update(body).digest("hex") !== hash
        )
          throw Error();
        const bundle = verify(JSON.parse(body));
        if (bundle.run !== run) throw Error();
        const dest = path.join(dir, run + ".json");
        const candidate = path.join(dir, ".partial-" + randomUUID());
        const fd = fs.openSync(candidate, "wx", 0o600);
        temp = candidate;
        try {
          fs.writeFileSync(fd, body);
          fs.fsyncSync(fd);
        } finally {
          fs.closeSync(fd);
        }
        fs.linkSync(temp, dest);
        accepted = true;
        res.writeHead(201, { "x-test-sha256": hash, connection: "close" });
        res.end();
      } catch {
        if (!res.headersSent) reject(400);
      } finally {
        clearTimeout(timer);
        if (temp) fs.unlinkSync(temp);
        busy = false;
      }
    },
  );
  server.maxConnections = 4;
  server.headersTimeout = 5000;
  server.setTimeout(12000, (s) => s.destroy());
  server.on("clientError", (_, s) => s.destroy());
  const close = () => {
    if (closed) return;
    closed = true;
    server.close();
    server.closeAllConnections();
    if (fs.existsSync(socket)) fs.unlinkSync(socket);
    fs.rmdirSync(ipc);
    if (!fs.readdirSync(dir).length) fs.rmdirSync(dir);
  };
  return { server, socket, dir, close };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    if (process.argv.length !== 4) throw Error();
    process.umask(0o077);
    const r = startReceiver(...process.argv.slice(2));
    const timer = setTimeout(() => r.close(), 30 * 60 * 1000);
    timer.unref();
    for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"])
      process.once(sig, () => r.close());
    r.server.once("error", () => {
      r.close();
      process.exitCode = 1;
    });
    r.server.listen(r.socket, () => {
      fs.chmodSync(r.socket, 0o600);
      console.log(r.socket);
    });
  } catch {
    console.error("Private test diagnostics receiver prerequisite failed.");
    process.exitCode = 1;
  }
}
