// Synthetic consumer Rush wrapper. No network, install or registry credentials.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { uid, gid, home } = JSON.parse(fs.readFileSync("expected.json", "utf8"));
const phase = process.argv[2];
assert.deepEqual([process.geteuid(), process.getegid()], [uid, gid]);
assert.deepEqual([...new Set(process.getgroups())], [gid]);
assert.equal(process.env.HOME, home);
assert.equal(os.userInfo().homedir, home);
assert.equal(os.homedir(), home);
assert.equal(
  execFileSync("/bin/bash", ["-lc", 'printf %s "$HOME"'], { encoding: "utf8" }),
  home,
);
assert.equal(
  execFileSync("git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
  }).trim(),
  "/workspace",
);
for (const parent of [
  ".",
  "common/temp",
  ".git",
  home,
  path.join(home, ".cache"),
  os.tmpdir(),
]) {
  fs.mkdirSync(parent, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(parent, "rd-write-"));
  const stat = fs.statSync(tmp);
  assert.deepEqual([stat.uid, stat.gid], [uid, gid]);
  fs.writeFileSync(path.join(tmp, "before"), "ok");
  fs.renameSync(path.join(tmp, "before"), path.join(tmp, "after"));
  fs.unlinkSync(path.join(tmp, "after"));
  fs.rmdirSync(tmp);
}
assert.throws(() => fs.openSync("/etc/passwd", "r+"), { code: "EACCES" });
assert.throws(() => fs.accessSync("system-file-link", fs.constants.W_OK), {
  code: "EACCES",
});
fs.appendFileSync("execution.log", phase + "\n");
