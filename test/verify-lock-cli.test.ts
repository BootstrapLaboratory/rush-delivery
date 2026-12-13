import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import {
  git,
  receipt,
  scope,
  tagSnapshot,
  validate,
} from "../verify-lock/lock.mjs";

const cli = path.resolve("verify-lock/cli.mjs");
const pin = Buffer.from(
  '[["version","2"]]\n["","oci-sha",["private.example/image"],"fixture"]',
);
const module = "github.com/BootstrapLaboratory/rush-delivery@" + "1".repeat(40);
const target = "worker";
const repository = "https://github.com/example/consumer.git";
const fake = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
if (process.env.PRIVATE_RELEASE_TOKEN || process.env.DOCKER_CONFIG || process.env.RD_LOCK_SOURCE_TOKEN || process.env.GITHUB_TOKEN) process.exit(90);
if (args.length === 1 && args[0] === 'version') console.log('version: v1.0.0-beta.32');
else if (args.at(-1) === 'version') console.log('v1.0.0-beta.32+1a5c6d85');
else {
  const ws = args[1], script = args.at(-1);
  if (args[0] !== '-W' || !script.includes('--dry-run=true') || !script.includes('--application-image-provider=off') ||
      /socket|env-file|runtime-files/.test(script)) process.exit(91);
  if (script.includes('drift-worker')) fs.appendFileSync(ws+'/dagger.lock', '\\n');
  if (script.includes('bad-output')) { console.error('private.example/image'); process.exit(2); }
  const target = script.includes('drift-worker') ? 'drift-worker' : 'worker';
  console.log(JSON.stringify({dryRun:true,environment:'prod',plan:{selectedTargets:[target]},results:[{target,status:'success'}]}));
}`;

test("no checkout: immutable Git blob, clean subprocess, job binding, private reseed and cleanup", (t) => {
  const temp = fs.mkdtempSync("/tmp/rd-lock-tests-");
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const repo = path.join(temp, "origin"),
    bin = path.join(temp, "bin"),
    output = path.join(temp, "outputs");
  fs.mkdirSync(repo);
  fs.mkdirSync(bin);
  git(repo, ["init", "-q"]);
  const commit = () => {
    git(repo, ["add", "dagger.lock"]);
    git(repo, [
      "-c",
      "user.name=fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "commit",
      "-qm",
      "fixture",
    ]);
    return git(repo, ["rev-parse", "HEAD"]).toString().trim();
  };
  fs.writeFileSync(path.join(repo, "dagger.lock"), pin);
  const sha = commit();
  git(repo, ["tag", "test-version", sha]);
  fs.appendFileSync(path.join(repo, "dagger.lock"), "\n");
  commit(); // a later HEAD must not change the selected bytes
  const gitBin = spawnSync("sh", ["-c", "command -v git"], {
    encoding: "utf8",
  }).stdout.trim();
  // Substitute only the HTTPS transport with our public synthetic origin.
  fs.writeFileSync(
    path.join(bin, "git"),
    `#!/bin/bash
GIT_ALLOW_PROTOCOL=file exec '${gitBin}' -c 'url.file://${repo}.insteadOf=${repository}' "$@"\n`,
    { mode: 0o755 },
  );
  fs.writeFileSync(path.join(bin, "dagger"), fake, { mode: 0o755 });
  fs.writeFileSync(
    path.join(bin, "docker"),
    '#!/bin/sh\ncase "$2" in show) echo named-context;; *) exit 1;; esac\n',
    { mode: 0o755 },
  );
  const env = {
    // This fake job has its own transport, tools and credentials. Do not copy
    // the outer self-check's engine session into a purportedly fresh job.
    // The negative controls below introduce forbidden overrides deliberately.
    HOME: temp,
    PATH: bin + ":" + process.env.PATH,
    GITHUB_REPOSITORY: "example/consumer",
    RD_MODULE: module,
    RD_TARGET: target,
    RD_SHA: sha,
    RD_REPOSITORY: repository,
    RD_KIND: "managed",
    GITHUB_OUTPUT: output,
    DAGGER_ENGINE: "container+docker://rd-beta32-fixture",
    DOCKER_HOST: "unix:///tmp/synthetic-docker.sock",
    DAGGER_LEAVE_OLD_ENGINE: "true",
    GITHUB_TOKEN: "sentinel",
    RD_LOCK_SOURCE_TOKEN: "sentinel",
    PRIVATE_RELEASE_TOKEN: "sentinel",
    DOCKER_CONFIG: "sentinel",
    RD_TARGETS: '["worker"]',
    RD_EVENT: "workflow_call",
    RD_ENTRY: "workflow",
    RD_MODE: "git",
    RD_REPO: "",
    RD_RELEASE: "[]",
    RD_EXTRA: "",
    RD_FLAGS: "--progress plain",
    RD_RUNTIME: "v1.0.0-beta.32",
    RD_ENVIRONMENT: "prod",
    RD_ARTIFACT: "deploy-target",
    RD_PREFIX: "deploy/prod",
    RD_TOOLCHAIN: "off",
    RD_CACHE: "off",
  };
  const run = (command: string, extra: NodeJS.ProcessEnv = {}) =>
    spawnSync(process.execPath, [cli, command], {
      cwd: temp,
      env: { ...env, ...extra },
      encoding: "utf8",
    });
  const verified = run("action-verify");
  assert.equal(verified.status, 0, verified.stderr);
  const expected = receipt(
    scope({ sha, target, module, repository }),
    pin,
    tagSnapshot(repo),
  );
  assert.equal(fs.readFileSync(output, "utf8"), "receipt=" + expected + "\n");
  const seed = run("action-seed", { RD_RECEIPT: expected });
  assert.equal(seed.status, 0, seed.stderr);
  const ws = fs.readFileSync(output, "utf8").match(/^workspace=(.+)$/m)![1]!;
  try {
    assert.deepEqual(fs.readFileSync(path.join(ws, "dagger.lock")), pin);
    for (const change of [
      { RD_RECEIPT: "" },
      { RD_TARGETS: '["another"]' },
      { RD_EXTRA: "--dry-run=false" },
      { RD_MODE: "local_copy" },
      { RD_MODULE: module.replaceAll("1", "2") },
      { RD_RUNTIME: "v0.21.12" },
      { RD_CACHE: "registry" },
      { DAGGER_SESSION_PORT: "12345" },
      { DAGGER_SESSION_PORT: "" },
      { DAGGER_SESSION_TOKEN: "" },
      { _EXPERIMENTAL_DAGGER_RUNNER_HOST: "stale" },
      { DOCKER_CONTEXT: "alternate" },
      { DOCKER_HOST: "" }, // on-disk context differs from isolated HOME
    ]) {
      assert.equal(
        run("action-seed", { RD_RECEIPT: expected, ...change }).status,
        1,
      );
    }
  } finally {
    assert.equal(run("clean-workspace", { RD_LOCK_WORKSPACE: ws }).status, 0);
  }
  assert.equal(fs.existsSync(ws), false);
  git(repo, ["tag", "new-version", sha]);
  assert.match(
    run("action-seed", { RD_RECEIPT: expected }).stderr,
    /mismatched verify-lock receipt/,
  );
  const ordinary = (extra: NodeJS.ProcessEnv, bytes: Buffer | null) => {
    fs.writeFileSync(output, "");
    const r = run("action-workspace", extra);
    assert.equal(r.status, 0, r.stderr);
    const written = fs.readFileSync(output, "utf8");
    const match = /^workspace=(.+)$/m.exec(written);
    assert.ok(match);
    assert.equal(written.includes("lock-sha256="), bytes !== null);
    assert.doesNotMatch(written, /receipt=/);
    const workspace = match[1]!;
    try {
      if (bytes)
        assert.deepEqual(
          fs.readFileSync(path.join(workspace, "dagger.lock")),
          bytes,
        );
      else
        assert.equal(fs.existsSync(path.join(workspace, "dagger.lock")), false);
    } finally {
      assert.equal(
        run("clean-workspace", { RD_LOCK_WORKSPACE: workspace }).status,
        0,
      );
    }
  };
  ordinary({}, pin); // selected Git SHA, not later branch HEAD or runner CWD
  ordinary(
    { RD_LOCK_CHECKOUT: repo, RD_REPOSITORY: "git@example.invalid:repo.git" },
    pin,
  );
  ordinary(
    { RD_MODE: "local_copy", RD_LOCAL_ROOT: repo },
    Buffer.concat([pin, Buffer.from("\n")]),
  );
  const noLock = path.join(temp, "source without lock");
  fs.mkdirSync(noLock);
  ordinary({ RD_MODE: "local_copy", RD_LOCAL_ROOT: noLock }, null);
  fs.symlinkSync(
    path.join(repo, "dagger.lock"),
    path.join(noLock, "dagger.lock"),
  );
  assert.equal(
    run("action-workspace", { RD_MODE: "local_copy", RD_LOCAL_ROOT: noLock })
      .status,
    1,
  );
  assert.equal(run("action-workspace", { RD_SHA: "e".repeat(40) }).status, 1);
  git(repo, ["rm", "-q", "dagger.lock"]);
  git(repo, [
    "-c",
    "user.name=fixture",
    "-c",
    "user.email=t@example.invalid",
    "commit",
    "-qm",
    "absent",
  ]);
  ordinary(
    { RD_SHA: git(repo, ["rev-parse", "HEAD"]).toString().trim() },
    null,
  );
  fs.symlinkSync("absent", path.join(repo, "dagger.lock"));
  assert.equal(run("action-workspace", { RD_SHA: commit() }).status, 1);
  const project = path.join(temp, "local");
  fs.mkdirSync(project);
  git(project, ["init", "-q"]);
  git(project, [
    "-c",
    "user.name=fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "commit",
    "-qm",
    "empty",
    "--allow-empty",
  ]);
  const init = () =>
    spawnSync(
      process.execPath,
      [
        cli,
        "init-lock",
        "--checkout",
        project,
        "--module",
        module,
        "--target",
        target,
      ],
      { env, encoding: "utf8" },
    );
  fs.writeFileSync(path.join(project, ".gitignore"), "/dagger.lock\n");
  assert.match(init().stderr, /ignored dagger.lock/);
  fs.unlinkSync(path.join(project, ".gitignore"));
  const initialized = init();
  assert.equal(initialized.status, 0, initialized.stderr);
  assert.equal(
    fs.readFileSync(path.join(project, "dagger.lock"), "utf8"),
    '[["version","2"]]\n',
  );
  assert.equal(git(project, ["ls-files", "--", "dagger.lock"]).length, 0);
  for (const [extra, expectedError] of [
    [{ RD_TARGET: "drift-worker" }, /changed after successful preparation/],
    [{ RD_TARGET: "bad-output" }, /preparation failed/],
    [
      { RD_REPOSITORY: "https://github.com/different/consumer.git" },
      /different repository/,
    ],
    [{ DAGGER_ENGINE: "" }, /job-owned/],
  ] as const) {
    fs.writeFileSync(output, "");
    const r = run("action-verify", extra);
    assert.equal(r.status, 1);
    assert.match(r.stderr, expectedError);
    assert.doesNotMatch(r.stderr, /sentinel|private\.example/);
    assert.equal(
      fs.readFileSync(output, "utf8"),
      "RD_TARGET" in extra && extra.RD_TARGET === "drift-worker"
        ? "refusal=lock-drift\n"
        : "",
    );
  }
});

test("invalid tuples cannot be repaired silently; action gates precede release inputs", () => {
  for (const row of [
    '["","op",[],""]',
    '["","op",[{}],"value"]',
    '["","op",[["k",1],["k",2]],"value"]',
  ]) {
    assert.throws(() => validate(Buffer.from('[["version","2"]]\n' + row)));
  }
  const action = parse(fs.readFileSync("action.yml", "utf8"));
  const ids = action.runs.steps.map((s: { id: string }) => s.id);
  assert.ok(ids.indexOf("lock") < ids.indexOf("prepare"));
  for (const id of ["selection", "dagger"]) {
    const step = action.runs.steps[ids.indexOf(id)];
    assert.match(
      step.env.RD_WORKSPACE,
      /steps\.lock\.outputs\.workspace \|\| steps\.ordinary\.outputs\.workspace/,
    );
    assert.equal(step.env.DOCKER_HOST, undefined); // retain the runner transport
  }
});
