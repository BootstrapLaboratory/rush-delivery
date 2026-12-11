// Disposable, read-only smart HTTP Git service inside the engine network.
const http = require("node:http");
const { spawn } = require("node:child_process");
const expected =
  "Basic " +
  Buffer.from("fixture-user:" + process.env.FIXTURE_TOKEN).toString("base64");
http
  .createServer((request, response) => {
    const url = new URL(request.url, "http://git.invalid");
    if (request.headers.authorization !== expected) {
      response.writeHead(401, { "www-authenticate": 'Basic realm="fixture"' });
      return response.end();
    }
    if (
      !(
        url.pathname === "/repo.git/info/refs" &&
        url.search === "?service=git-upload-pack" &&
        request.method === "GET"
      ) &&
      !(
        url.pathname === "/repo.git/git-upload-pack" &&
        request.method === "POST"
      )
    ) {
      response.writeHead(403);
      return response.end();
    }
    const git = spawn("git", ["http-backend"], {
      env: {
        PATH: "/usr/bin:/bin",
        GIT_PROJECT_ROOT: "/srv",
        GIT_HTTP_EXPORT_ALL: "1",
        PATH_INFO: url.pathname,
        QUERY_STRING: url.search.slice(1),
        REQUEST_METHOD: request.method,
        CONTENT_TYPE: request.headers["content-type"] ?? "",
        CONTENT_LENGTH: request.headers["content-length"] ?? "",
      },
    });
    request.pipe(git.stdin);
    let header = Buffer.alloc(0);
    git.stdout.on("data", (chunk) => {
      if (header === null) return response.write(chunk);
      header = Buffer.concat([header, chunk]);
      const end = header.indexOf("\r\n\r\n");
      if (end < 0) return;
      for (const line of header.subarray(0, end).toString().split("\r\n")) {
        const pos = line.indexOf(":");
        if (pos > 0)
          response.setHeader(line.slice(0, pos), line.slice(pos + 1).trim());
      }
      response.write(header.subarray(end + 4));
      header = null;
    });
    git.on("close", (code) => (code ? response.destroy() : response.end()));
  })
  .listen(8080, "0.0.0.0");
