import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { checkout } from "../verify-lock/lock.mjs";
import {
  committedLock,
  generatedLock,
  seedWorkspace,
  verifyAfter,
} from "./scripts/lib/consumer-lock-oracle.mjs";

const good = Buffer.from(
  '# fixture\n[["version","2"]]\n["","oci-sha",["example.invalid/test:1"],"sha256:' +
    "a".repeat(64) +
    '"]',
);
const sentinel = "PRIVATE-COORDINATE-NOT-FOR-LOGS";
function refused(operation: () => unknown, stage: string) {
  assert.throws(operation, (error: Error) => {
    assert.ok(error.message.includes(stage + " refused"));
    assert.match(error.message, /review dagger\.lock and commit/);
    assert.ok(!error.message.includes(sentinel));
    return true;
  });
}

for (const state of [
  "absent",
  "untracked",
  "ignored",
  "modified",
  "staged-only",
  "staged-deletion",
  "missing-worktree",
  "invalid-bytes",
  "invalid-row",
  "tracked-symlink",
  "worktree-symlink",
  "executable",
  "unrelated-dirty",
  "unchanged",
]) {
  test("consumer lock preflight: " + state, (t) => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), "rd-lock-contract-"));
    t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
    const file = path.join(repo, "dagger.lock");
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
    git("init", "-q");
    fs.writeFileSync(path.join(repo, "fixture"), good);
    if (state === "tracked-symlink") fs.symlinkSync("fixture", file);
    else if (!["absent", "untracked", "ignored"].includes(state)) {
      fs.writeFileSync(
        file,
        state === "invalid-bytes"
          ? sentinel
          : state === "invalid-row"
            ? '[["version","2"]]\n["' + sentinel + '"]'
            : good,
      );
    }
    if (state === "ignored")
      fs.writeFileSync(path.join(repo, ".gitignore"), "/dagger.lock\n");
    git("add", ".");
    git(
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "-c",
      "commit.gpgSign=false",
      "commit",
      "-qm",
      "pins",
    );
    const sha = git("rev-parse", "HEAD");
    if (state === "modified" || state === "staged-only")
      fs.appendFileSync(file, "\n");
    if (state === "staged-only") {
      git("add", "--", "dagger.lock");
      fs.writeFileSync(file, good);
    }
    if (state === "staged-deletion") git("rm", "--cached", "--", "dagger.lock");
    if (state === "untracked" || state === "ignored")
      fs.writeFileSync(file, good);
    if (state === "worktree-symlink" || state === "missing-worktree")
      fs.unlinkSync(file);
    if (state === "worktree-symlink") fs.symlinkSync("fixture", file);
    if (state === "executable") fs.chmodSync(file, 0o755);
    if (state === "unrelated-dirty")
      fs.writeFileSync(path.join(repo, "fixture"), sentinel);
    if (state === "unchanged" || state === "unrelated-dirty") {
      assert.deepEqual(checkout(repo, sha, false), good);
      assert.ok(committedLock(repo, sha).equals(good));
      verifyAfter(repo, good);
    } else {
      refused(() => committedLock(repo, sha), "preparation");
      assert.throws(() => checkout(repo, sha, false));
    }
  });
}

test("private workspace seed never follows a link or overwrites; post-run loss and replacement fail closed", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rd-lock-workspace-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const ws = path.join(tmp, "work space"),
    file = path.join(ws, "dagger.lock");
  fs.mkdirSync(ws);
  fs.symlinkSync(ws, path.join(tmp, "alias"));
  refused(() => seedWorkspace(path.join(tmp, "alias"), good), "workspace seed");
  refused(() => verifyAfter(ws, good), "post-run");
  seedWorkspace(ws, good);
  refused(() => seedWorkspace(ws, Buffer.from(sentinel)), "workspace seed");
  assert.ok(generatedLock(ws).equals(good));
  fs.renameSync(file, path.join(tmp, "outside"));
  fs.symlinkSync(path.join(tmp, "outside"), file);
  refused(() => generatedLock(ws), "initialization");
  refused(() => seedWorkspace(ws, Buffer.from(sentinel)), "workspace seed");
  refused(() => verifyAfter(ws, good), "post-run");
  assert.ok(fs.readFileSync(path.join(tmp, "outside")).equals(good));
});
