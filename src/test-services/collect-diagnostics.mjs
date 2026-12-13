import fs from "node:fs";
import path from "node:path";
import { request } from "node:http";
import { createHash } from "node:crypto";
import {
  cap,
  maxBody,
  verify,
  safeName,
  uuid,
  maxPackages,
} from "./diagnostic-protocol.mjs";
import { pathToFileURL } from "node:url";

// The two snapshots are read-only and no repository process runs here: no
// writer can swap an ancestor between lstat and open. Never follow links.
export function readStream(root, folder, leaf) {
  if (
    typeof folder !== "string" ||
    folder.length > 512 ||
    !folder
      .split("/")
      .every(
        (x) =>
          /^[a-zA-Z0-9_@.-]+$/.test(x) &&
          x !== "." &&
          x !== ".." &&
          !x.includes("\n"),
      )
  )
    return { state: "unavailable" };
  let dir = root,
    fd;
  try {
    for (const part of [...folder.split("/"), "rush-logs"]) {
      dir = path.join(dir, part);
      if (!fs.lstatSync(dir).isDirectory()) throw Error();
    }
    const file = path.join(dir, leaf);
    if (!fs.lstatSync(file).isFile()) throw Error();
    fd = fs.openSync(
      file,
      fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | fs.constants.O_NOFOLLOW,
    );
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1) throw Error();
    const buf = Buffer.alloc(cap + 1);
    let n = 0;
    while (n < buf.length) {
      const got = fs.readSync(fd, buf, n, buf.length - n, null);
      if (!got) break;
      n += got;
    }
    return {
      state: n > cap ? "truncated" : "complete",
      base64: buf.subarray(0, Math.min(n, cap)).toString("base64"),
    };
  } catch (e) {
    return { state: e.code === "ENOENT" ? "missing" : "unavailable" };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
export function collect(before, after, projects, run, limited) {
  const packages = projects.map(({ packageName: name, projectFolder }) => {
    if (!safeName(name)) throw Error();
    const stream = (s) => {
      const leaf =
        name.split("/").at(-1) +
        ".test" +
        (s === "stderr" ? ".error" : "") +
        ".log";
      const old = readStream(before, projectFolder, leaf),
        now = readStream(after, projectFolder, leaf);
      if (old.state === "unavailable") return { state: "unavailable" };
      if (
        now.base64 !== undefined &&
        old.state === now.state &&
        old.base64 === now.base64
      )
        return { state: "unchanged" };
      return now;
    };
    return { name, combined: stream("combined"), stderr: stream("stderr") };
  });
  return verify({ version: 1, run, operation: "test", limited, packages });
}
async function submit() {
  const { projects, run, limited } = JSON.parse(
    fs.readFileSync("/catalog.json", "utf8"),
  );
  if (!Array.isArray(projects) || projects.length > maxPackages || !uuid(run))
    throw Error();
  const body = Buffer.from(
    JSON.stringify(collect("/before", "/after", projects, run, limited)),
  );
  if (body.length > maxBody) throw Error();
  const hash = createHash("sha256").update(body).digest("hex");
  await new Promise((ok, no) => {
    const req = request(
      {
        socketPath: "/diagnostics.sock",
        method: "PUT",
        path: "/v1/rush-test/" + run,
        headers: { "content-length": body.length, "x-test-sha256": hash },
        signal: AbortSignal.timeout(10000),
      },
      (res) => {
        res.resume();
        res.on("error", no);
        res.on("end", () =>
          res.statusCode === 201 && res.headers["x-test-sha256"] === hash
            ? ok()
            : no(Error()),
        );
      },
    );
    req.on("error", no);
    req.end(body);
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await submit().then(
    () => process.stdout.write("RD_PRIVATE_DIAGNOSTICS_ACCEPTED"),
    () => {
      process.exitCode = 1;
    },
  );
