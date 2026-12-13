import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

test("Action preserves argv, separates the probe, and never prints private child logs", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "action cli "));
  try {
    const output = path.join(dir, "outputs");
    const capture = path.join(dir, "args");
    await writeFile(path.join(dir, "dagger"), [
      "#!/usr/bin/env node",
      "require('fs').writeFileSync(process.env.CAPTURE, JSON.stringify(process.argv.slice(2)))",
      "console.error('https://dagger.cloud/example/traces/A0123')",
      "console.error('Private Grype evidence: retained /never-display-me')",
      "console.error('critical=0 high=1 medium=0 low=0 negligible=0 unknown=2 private-id')",
      "process.stdout.write('true'); process.exit(Number(process.env.STATUS || 0))",
    ].join("\n"), { mode: 0o700 });
    const args = ["workflow", '--force-targets-json=["target with spaces"]'];
    await writeFile(path.join(dir, "delivery.argv"), args.join("\0") + "\0");
    await writeFile(path.join(dir, "selection.argv"), "workflow-needs-scan-evidence\0");
    const env = {
      PATH: dir + ":" + process.env.PATH,
      CAPTURE: capture, GITHUB_OUTPUT: output, RD_INPUT_DIR: dir,
      RD_WORKSPACE: dir, RD_MODULE: "module path", RD_WORKDIR: dir, RD_FLAGS: "--progress plain",
      RD_VERB: "call", RD_IPC: dir, RD_EXTRA: "--value='a b' '$(not-a-host-command)'",
      RD_SUMMARY_PATH: path.join(dir, "summary"),
    };
    const run = (phase: string, overrides = {}) => spawnSync("python3",
      ["github-action/run-cli.py", phase], { env: { ...env, ...overrides }, encoding: "utf8" });
    const seen = async () => JSON.parse(await readFile(capture, "utf8"));
    const prefix = ["--progress", "plain", "-W", dir, "-m", "module path"];
    const extra = ["--value=a b", "$(not-a-host-command)"];
    assert.equal(run("selection").status, 0);
    assert.deepEqual(await seen(), [...prefix, "call", "workflow-needs-scan-evidence", ...extra]);
    assert.equal(run("delivery").status, 0);
    assert.deepEqual(await seen(), [...prefix, "call", ...args, ...extra, "--scan-evidence-socket=" + dir + "/sink.sock"]);
    assert.match(await readFile(output, "utf8"), /\ntrue\n[^\n]+\ntraceURL=https:\/\/dagger.cloud\/example\/traces\/A0123/);
    assert.doesNotMatch(await readFile(env.RD_SUMMARY_PATH, "utf8"), /private-id|never-display/);
    for (const phase of ["delivery", "selection"]) {
      assert.equal(run(phase, { RD_VERB: "shell" }).status, 0);
      assert.deepEqual(await seen(), [...prefix, path.join(dir, phase === "delivery" ? "dagger-shell" : "dagger-selection")]);
    }
    const before = await readFile(output, "utf8");
    const rejected = run("delivery", { STATUS: "13" });
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /exit 13/);
    assert.match(rejected.stderr, /private Grype evidence retained/);
    assert.match(rejected.stderr, /unknown=2/);
    assert.doesNotMatch(rejected.stdout + rejected.stderr, /never-display|private-id/);
    assert.equal(await readFile(output, "utf8"), before);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("setup reuses only the exact beta CLI, without asking it for --silent version", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "rd-setup-"));
  try {
    await writeFile(path.join(dir, "dagger"), "#!/bin/sh\n[ \"$#/$1\" = 1/version ] || exit 2\nprintf 'version:     v1.0.0-beta.32\\ncommit:      1a5c6d85\\n'\n", { mode: 0o700 });
    const run = (version: string) => spawnSync("bash", ["github-action/setup-cli.sh"], {
      env: { PATH: dir + ":" + process.env.PATH, RD_VERSION: version }, encoding: "utf8",
    });
    assert.equal(run("v1.0.0-beta.32").status, 0);
    assert.notEqual(run("v0.21.12").status, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
