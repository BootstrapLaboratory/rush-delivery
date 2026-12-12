import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { git, receipt, scope, validate } from "../verify-lock/lock.mjs";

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
  fs.appendFileSync(path.join(repo, "dagger.lock"), "\n");
  commit(); // a later HEAD must not change the selected bytes
  const gitBin = spawnSync("sh", ["-c", "command -v git"], {
    encoding: "utf8",
  }).stdout.trim();
  // Substitute only the HTTPS transport with our public synthetic origin.
  fs.writeFileSync(
    path.join(bin, "git"),
    `#!/bin/bash
exec '${gitBin}' -c 'url.file://${repo}.insteadOf=${repository}' "$@"\n`,
    { mode: 0o755 },
  );
  fs.writeFileSync(path.join(bin, "dagger"), fake, { mode: 0o755 });
  const env = {
    ...process.env,
    PATH: bin + ":" + process.env.PATH,
    GITHUB_REPOSITORY: "example/consumer",
    RD_MODULE: module,
    RD_TARGET: target,
    RD_SHA: sha,
    RD_REPOSITORY: repository,
    RD_KIND: "managed",
    GITHUB_OUTPUT: output,
    DAGGER_ENGINE: "container+docker://rd-beta32-fixture",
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
  const expected = receipt(scope({ sha, target, module, repository }), pin);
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
    assert.equal(fs.readFileSync(output, "utf8"), "");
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
  for (const id of ["selection", "dagger"])
    assert.match(
      action.runs.steps[ids.indexOf(id)].with["dagger-flags"],
      /steps\.lock\.outputs\.workspace/,
    );
});
