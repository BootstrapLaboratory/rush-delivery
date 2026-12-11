const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const [uid, gid] = JSON.parse(
  fs.readFileSync(path.join(root, "expected-ids.json")),
);
const identity = [process.geteuid(), process.getegid()];
assert.deepEqual(identity, [uid, gid]);
assert.equal(process.env.FIXTURE_TOKEN, undefined);
assert.equal(
  execFileSync("git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
  }).trim(),
  "/workspace",
);
assert.equal(os.userInfo().homedir, process.env.HOME);
assert.deepEqual([...new Set(process.getgroups())], [gid]);

for (const parent of [
  process.cwd(),
  path.join(os.homedir(), ".cache"),
  path.join(root, "common/temp"),
  os.tmpdir(),
]) {
  fs.mkdirSync(parent, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(parent, "rd-consumer-"));
  try {
    const file = path.join(tmp, "write");
    fs.writeFileSync(file, "ok");
    for (const name of [tmp, file]) {
      const { uid: owner, gid: group } = fs.statSync(name);
      assert.deepEqual([owner, group], identity);
    }
    fs.renameSync(file, file + ".done");
  } finally {
    fs.rmSync(tmp, { recursive: true });
  }
}
fs.appendFileSync(
  "identity.log",
  process.argv[2] + " " + identity.join(":") + "\n",
);
