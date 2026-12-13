// Trusted wrapper, supplied on stdin. The project inherits neither the wrapper's
// stdout nor the diagnostics socket. Never forward a child line, even on error.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
let child;
async function main() {
  const [catalog, ...args] = process.argv.slice(2);
  const names = JSON.parse(fs.readFileSync(catalog, "utf8")).map(
    (p) => p.packageName,
  );
  const known = new Map(names.map((name, i) => [name, i])),
    ids = new Set();
  const proc = spawn(process.execPath, args, {
    stdio: ["ignore", "pipe", "pipe"],
  });
  child = proc;
  for (const stream of [proc.stdout, proc.stderr]) {
    let line = "",
      discard = false;
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => {
      for (const part of chunk.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
        if (!discard && line.length + part.length <= 2048) line += part;
        else discard = true;
        if (part.endsWith("\n")) {
          if (!discard) {
            const m =
              /^--\[ FAILURE: ([^ ]+)(?: \(test\))? \]-*\[ [^\]\n]+ \]--$/.exec(
                line.replace(/\x1b\[[0-9;]*m/g, "").trim(),
              );
            if (m && known.has(m[1]) && ids.size < 33) ids.add(known.get(m[1]));
          }
          line = "";
          discard = false;
        }
      }
    });
  }
  const [code, signal] = await new Promise((ok, no) => {
    proc.once("error", no);
    proc.once("close", (c, s) => ok([c, s]));
  });
  if (code !== 0 || signal) {
    process.stdout.write(JSON.stringify([...ids]));
    process.exitCode = Number.isInteger(code) && code > 0 ? code : 1;
  }
}
for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"])
  process.once(sig, () => {
    child?.kill(sig);
    process.exit(1);
  });
process.umask(0o077);
main().catch(() => {
  process.exitCode = 1;
});
