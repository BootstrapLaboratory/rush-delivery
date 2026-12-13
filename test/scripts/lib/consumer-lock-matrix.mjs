import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { root } from "./rush-entrypoint-fixture.mjs";
import {
  prepareConsumer,
  fingerprint,
  consumerCliEnv,
} from "./rush-consumer-fixture.mjs";
import {
  committedLock,
  generatedLock,
  lockRows,
  seedWorkspace,
  verifyAfter,
} from "./consumer-lock-oracle.mjs";

const exec = promisify(execFile);
const git = (repo, ...args) =>
  execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
const lock = (dir) => path.join(dir, "dagger.lock");
const commit = (repo) => {
  git(repo, "add", "--", "dagger.lock");
  git(
    repo,
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "-c",
    "commit.gpgSign=false",
    "commit",
    "-qm",
    "fixture lock",
  );
  return git(repo, "rev-parse", "HEAD");
};

export async function runLockMatrix({ moduleRef, settings, assertOutput }) {
  const f = prepareConsumer("fresh");
  let sequence = 0;
  async function pack(repo, sha, managed, workspace) {
    const target = managed ? "control-plane-api" : "matrix-worker";
    const out = path.join(f.scratch, "planned-" + sequence++);
    const args = [
      ...(workspace ? ["-W", workspace] : []),
      "-m",
      moduleRef,
      "--silent",
      "call",
      ...(managed
        ? [
            "build-and-package-deploy-targets",
            "--ci-plan-file=ci/oci-plan.json",
          ]
        : [
            "build-and-package-oci-artifacts",
            '--targets-json=["matrix-worker"]',
          ]),
      "--repo=.",
      "--git-sha=" + sha,
      "--application-image-provider=off",
      "--dry-run=true",
      // Check the real handoff and every project probe. Do not copy the pnpm
      // store, tool caches or Git history ten times just to inspect them.
      "filter",
      "--exclude=common/temp,**/node_modules,.git",
      "export",
      "--path=" + out,
    ];
    try {
      await exec("dagger", args, {
        ...settings,
        cwd: repo,
        env: consumerCliEnv(settings.env),
      });
    } catch {
      throw new Error(
        "Consumer lock fixture: provider-off packaging failed for " + target,
      );
    }
    execFileSync(process.execPath, [
      path.join(root, "test/scripts/verify-oci-example-dry-run.mjs"),
      out,
      sha,
      target,
    ]);
    assertOutput(f, out, target, !managed);
    console.log("Verified planned handoff:", target, sha);
  }
  const clone = (src, dest) => {
    const dir = path.join(f.scratch, dest);
    git(f.scratch, "clone", "-q", "--no-local", src, dir);
    return dir;
  };
  try {
    for (const managed of [true, false]) {
      const repo = clone(f.repo, managed ? "managed init" : "explicit init");
      assert.equal(fs.existsSync(lock(repo)), false);
      const others = fingerprint(repo, { exceptRootLock: true });
      await pack(repo, f.sha, managed);
      assert.equal(fingerprint(repo, { exceptRootLock: true }), others);
      const initial = generatedLock(repo);
      const sha = commit(repo);
      const fresh = clone(repo, managed ? "managed clone" : "explicit clone");
      const expected = committedLock(fresh, sha);
      assert.ok(expected.equals(initial));
      const before = fingerprint(fresh);
      await pack(fresh, sha, managed);
      verifyAfter(fresh, expected);
      assert.equal(fingerprint(fresh), before);
      if (managed) continue;

      // Seeded files on both sides could conceal a CLI that ignores -W.
      // Start with neither file present and prove exactly where it is created.
      const empty = path.join(f.scratch, "empty external workspace");
      fs.mkdirSync(empty, { mode: 0o700 });
      git(empty, "init", "-q");
      const pristine = fingerprint(f.repo);
      await pack(f.repo, f.sha, false, empty);
      assert.ok(generatedLock(empty).equals(initial));
      assert.equal(fingerprint(f.repo), pristine);

      // Run two sessions from the same immutable consumer CWD. Neither job
      // may resolve --repo=. against its empty, private external workspace.
      async function external(job) {
        const ws = path.join(f.scratch, "private workspace " + job);
        fs.mkdirSync(ws, { mode: 0o700 });
        git(ws, "init", "-q");
        seedWorkspace(ws, expected);
        await pack(fresh, sha, job === 1, ws);
        verifyAfter(ws, expected);
        await pack(fresh, sha, job === 1, ws);
        verifyAfter(ws, expected);
      }
      const jobs = await Promise.allSettled([external(1), external(2)]);
      for (const job of jobs) if (job.status === "rejected") throw job.reason;
      assert.equal(fingerprint(fresh), before);

      // Build a valid, committed lock with other real pins but deliberately
      // omit the runtime image lookup. This is not a malformed-input test.
      const omitted = (row) =>
        row[1] === "oci-sha" &&
        row[2][0] === "docker.io/library/node:24-bookworm-slim";
      assert.ok(lockRows(expected).some(omitted));
      const otherPins = fs
        .readFileSync(path.join(root, "dagger.lock"), "utf8")
        .split("\n")
        .filter((line) => !line.startsWith("[") || !omitted(JSON.parse(line)))
        .join("\n");
      fs.writeFileSync(lock(fresh), otherPins);
      const partialSha = commit(fresh);
      const partial = committedLock(fresh, partialSha);
      assert.ok(lockRows(partial).length > 0);
      const unchanged = fingerprint(fresh, { exceptRootLock: true });
      await pack(fresh, partialSha, false); // success AND a valid planned handoff
      assert.throws(() => verifyAfter(fresh, partial), /post-run refused/);
      const rows = lockRows(generatedLock(fresh));
      assert.deepEqual(
        rows.filter(omitted),
        lockRows(expected).filter(omitted),
      );
      assert.deepEqual(
        rows.filter((row) => !omitted(row)),
        lockRows(partial),
      );
      assert.equal(fingerprint(fresh, { exceptRootLock: true }), unchanged);
    }
  } finally {
    f.cleanup();
  }
  assert.equal(fs.existsSync(f.scratch), false);
  console.log(
    "Consumer lock matrix passed: init, clone, concurrent seeded workspaces, successful call with refused drift.",
  );
}
