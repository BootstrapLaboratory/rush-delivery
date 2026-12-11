const fs = require("node:fs"),
  assert = require("node:assert/strict"),
  path = require("node:path");
const { uid, gid, expected, next, ticket } = JSON.parse(
  fs.readFileSync("fixture.json"),
);
assert.deepEqual(process.argv.slice(2), [
  "install",
  "--max-install-attempts",
  "1",
]);
assert.deepEqual([process.geteuid(), process.getegid()], [uid, gid]);
assert.equal(process.env.TOKEN, undefined);
const dir = "common/temp/node_modules",
  file = dir + "/.pnpm/probe",
  link = dir + "/link";
if (expected) {
  assert.equal(fs.readFileSync(link, "utf8"), expected);
  assert.equal(fs.readlinkSync(link), ".pnpm/probe");
  for (const name of [dir, file, link]) {
    const stat = fs.lstatSync(name);
    assert.deepEqual([stat.uid, stat.gid], [uid, gid]);
  }
  fs.accessSync(file, fs.constants.X_OK | fs.constants.W_OK);
} else {
  assert.ok(!fs.existsSync(dir));
  fs.mkdirSync(dir + "/.pnpm", { recursive: true });
  fs.symlinkSync(".pnpm/probe", link);
}
fs.writeFileSync(file, next, { mode: 0o755 });
fs.writeFileSync("receipt", ticket);
fs.writeFileSync(
  path.join(process.env.HOME, ".npmrc"),
  "private-fixture-marker",
);
