import * as assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, readFile, readdir, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDirectory, "..");
const scriptPath = path.join(repoRoot, "github-action", "prepare-workflow.sh");

function parseGithubOutput(contents: string): Record<string, string> {
  const outputs: Record<string, string> = {};
  const lines = contents.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const heredocMatch = /^([^<]+)<<(.+)$/.exec(line);

    if (heredocMatch === null) {
      continue;
    }

    const [, name, delimiter] = heredocMatch;
    const valueLines: string[] = [];
    index += 1;

    while (index < lines.length && lines[index] !== delimiter) {
      valueLines.push(lines[index]);
      index += 1;
    }

    outputs[name] = valueLines.join("\n");
  }

  return outputs;
}

function runPrepare(env: Record<string, string>, ...args: string[]) {
  const result = spawnSync("bash", [scriptPath, ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH ?? "",
      ...env,
    },
  });

  return result;
}

test("action metadata defines a composite action over dagger-for-github", () => {
  const metadata = parseYaml(
    readFileSync(path.join(repoRoot, "action.yml"), "utf8"),
  ) as {
    inputs: Record<string, { default?: string }>;
    outputs: Record<string, { value: string }>;
    runs: {
      steps: Array<{
        id?: string;
        if?: string;
        run?: string;
        env?: Record<string, string>;
        uses?: string;
        with?: Record<string, string>;
      }>;
      using: string;
    };
  };

  assert.equal(metadata.inputs.entrypoint.default, "workflow");
  assert.equal(metadata.inputs.repo.default, "");
  assert.equal(metadata.inputs["workflow-env"].default, "");
  assert.equal(metadata.inputs["workflow-env-file"].default, "");
  assert.equal(metadata.inputs["release-env"].default, "");
  assert.equal(metadata.inputs["release-env-file"].default, "");
  assert.equal(metadata.inputs["release-targets-json"].default, "[]");
  assert.equal(metadata.inputs["validate-targets-json"].default, "[]");
  assert.equal(metadata.inputs["application-image-provider"].default, "off");
  assert.equal(metadata.inputs["source-import-policy"].default, "bounded");
  assert.equal(
    metadata.inputs["source-import-ignore-file"].default,
    ".dagger/source-import.ignore",
  );
  assert.equal(metadata.inputs["dagger-version"].default, "v1.0.0-beta.32");
  assert.equal(metadata.runs.using, "composite");
  const steps = metadata.runs.steps;
  const daggerStep = steps.find((step) => step.id === "dagger");
  const probe = steps.find((step) => step.id === "selection");
  const evidence = steps.find((step) => step.id === "evidence");
  assert.ok(probe && evidence && daggerStep);
  assert.ok(steps.indexOf(probe) < steps.indexOf(evidence));
  assert.ok(steps.indexOf(evidence) < steps.indexOf(daggerStep));
  for (const step of [probe, daggerStep]) {
    assert.equal(
      step.uses,
      "dagger/dagger-for-github@27b130bf0f79a7f6fbbbe0fbca6760dc9bb40a77",
    );
    assert.equal(step.with?.verb, "${{ steps.prepare.outputs.verb == 'call' && 'call' || '' }}");
    assert.equal(step.with?.module, "${{ steps.prepare.outputs.module }}");
    assert.equal(step.with?.version, "${{ inputs.dagger-version }}");
    assert.equal(step.with?.workdir, "${{ steps.lock.outputs.workspace || inputs.workdir }}");
  }
  assert.match(probe.if ?? "", /steps\.prepare\.outputs\.probe-args != ''/);
  assert.equal(probe.with?.args, "${{ steps.prepare.outputs.probe-args }}");
  assert.ok(evidence.if);
  // Invalid/missing probe output must reach attach's strict parser; treating
  // it as false in a GitHub expression would bypass the failure locally tested below.
  assert.doesNotMatch(evidence.if, /steps\.selection\.outputs\.output/);
  assert.match(
    evidence.run ?? "",
    /prepare-workflow\.sh.*--attach-scan-evidence/,
  );
  assert.equal(
    evidence.env?.RD_NEEDS_EVIDENCE,
    "${{ steps.selection.outputs.output }}",
  );
  assert.equal(
    evidence.env?.RD_WORKFLOW_ARGS,
    "${{ steps.prepare.outputs.args }}",
  );
  assert.equal(
    evidence.env?.RD_WORKFLOW_VERB,
    "${{ steps.prepare.outputs.verb }}",
  );
  assert.equal(
    daggerStep.with?.args,
    "${{ steps.evidence.outputs.args || steps.prepare.outputs.args }}",
  );
  assert.equal(
    metadata.outputs["scan-evidence-dir"].value,
    "${{ steps.evidence.outputs.scan-evidence-dir }}",
  );
  const cleanup = steps.find((step) => step.env?.IPC_DIR);
  assert.match(cleanup?.if ?? "", /always\(\)/);
  assert.equal(
    cleanup?.env?.IPC_DIR,
    "${{ steps.evidence.outputs.scan-evidence-ipc }}",
  );
  assert.equal(
    cleanup?.env?.EVIDENCE_DIR,
    "${{ steps.evidence.outputs.scan-evidence-dir }}",
  );
  assert.equal(daggerStep?.with?.shell, undefined);
});

test("prepare workflow emits bounded local-copy Dagger Shell through the shared launcher", async () => {
  const tempDir = mkdtempSync(path.join(tmpdir(), "rush-delivery-action-"));
  const repository = path.join(tempDir, "repo with spaces");
  const outputPath = path.join(tempDir, "github-output");
  await mkdir(path.join(repository, ".dagger"), { recursive: true });
  await mkdir(path.join(repository, ".git"), { recursive: true });
  writeFileSync(path.join(repository, "rush.json"), "{}\n");
  writeFileSync(
    path.join(repository, ".dagger/source-import.ignore"),
    "**/generated\n!apps/api/generated\n",
  );

  const result = runPrepare({
    GITHUB_ACTION_PATH: repoRoot,
    GITHUB_OUTPUT: outputPath,
    GITHUB_SHA: "1234567890abcdef1234567890abcdef12345678",
    GITHUB_WORKSPACE: repository,
    INPUT_DRY_RUN: "true",
    INPUT_EXTRA_ARGS: "--host-workspace-dir=/trusted/workspace",
    INPUT_REPO: repository,
    INPUT_SOURCE_IMPORT_IGNORE_FILE: ".dagger/source-import.ignore",
    INPUT_SOURCE_IMPORT_POLICY: "bounded",
    INPUT_SOURCE_MODE: "local_copy",
    RUNNER_TEMP: tempDir,
  });

  assert.equal(result.status, 0, result.stderr);
  const outputs = parseGithubOutput(await readFile(outputPath, "utf8"));
  assert.equal(outputs.verb, "shell");
  // Trusted raw arguments can override the typed inputs. Dagger, not the
  // preparer's shell, determines their effective selection.
  assert.match(
    await readFile(outputs["probe-args"], "utf8"),
    /workflow-needs-scan-evidence/u,
  );
  assert.equal(outputs.args, path.join(outputs["input-dir"], "dagger-shell"));
  const daggerShell = await readFile(outputs.args, "utf8");
  assert.match(daggerShell, /^repo=\$\(host \| directory /u);
  assert.match(daggerShell, /--exclude='\*\*\/node_modules'/u);
  assert.match(daggerShell, /--exclude='\*\*\/generated'/u);
  assert.match(daggerShell, /--exclude='!apps\/api\/generated'/u);
  assert.match(daggerShell, /rush_delivery_input_0=\$\(host \| file /u);
  assert.match(daggerShell, /rush_delivery_input_1=\$\(host \| file /u);
  assert.match(daggerShell, /rush_delivery_input_2=\$\(host \| directory /u);
  assert.match(daggerShell, /rush_delivery_input_3=\$\(host \| unix-socket /u);
  assert.match(daggerShell, /local-source --repo=\$repo \| workflow/u);
  assert.match(daggerShell, /--host-workspace-dir=\/trusted\/workspace\n$/u);
  assert.doesNotMatch(daggerShell, /--source-mode/u);
  assert.doesNotMatch(daggerShell, /--source-repository-url/u);
  assert.equal((await stat(outputs.args)).mode & 0o777, 0o600);

  await rm(tempDir, { force: true, recursive: true });
});

test("Git source mode never reads local-copy ignore settings", async () => {
  const tempDir = mkdtempSync(path.join(tmpdir(), "rush-delivery-action-"));
  const outputPath = path.join(tempDir, "github-output");
  const result = runPrepare({
    GITHUB_ACTION_PATH: repoRoot,
    GITHUB_OUTPUT: outputPath,
    GITHUB_REF: "refs/heads/main",
    GITHUB_REPOSITORY: "owner/repo",
    GITHUB_SERVER_URL: "https://github.example",
    GITHUB_SHA: "1234567890abcdef1234567890abcdef12345678",
    INPUT_SOURCE_IMPORT_IGNORE_FILE: "../../must-not-be-read",
    INPUT_SOURCE_IMPORT_POLICY: "invalid-but-ignored",
    INPUT_SOURCE_MODE: "git",
    RUNNER_TEMP: tempDir,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    result.stderr.trim(),
    "[source-import] bounded local-copy settings are ignored in Git source mode",
  );
  const outputs = parseGithubOutput(await readFile(outputPath, "utf8"));
  assert.equal(outputs.verb, "call");
  assert.match(outputs.args, /--source-mode=git/u);

  await rm(tempDir, { force: true, recursive: true });
});

test("Action stages private inputs outside physical imports before Detect for both adapters", async (t) => {
  const temp = mkdtempSync(path.join(tmpdir(), "rd-staging-test-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const repo = path.join(temp, "repo");
  const inside = path.join(repo, "runner-temp");
  const safe = path.join(temp, "safe");
  const alias = path.join(temp, "alias");
  for (const dir of [
    inside,
    safe,
    path.join(repo, ".git"),
    path.join(repo, ".dagger"),
  ])
    await mkdir(dir, { recursive: true });
  writeFileSync(path.join(repo, "rush.json"), "{}");
  await symlink(inside, alias);
  const marker = path.join(temp, "runtime-marker");
  writeFileSync(marker, "fixture only");
  const dirs = new Set<string>();
  for (const policy of ["bounded", "legacy"]) {
    const output = path.join(temp, policy);
    const env = {
      GITHUB_ACTION_PATH: repoRoot,
      GITHUB_SHA: "a".repeat(40),
      GITHUB_OUTPUT: output,
      GITHUB_WORKSPACE: repo,
      RUNNER_TEMP: alias,
      TMPDIR: safe,
      INPUT_REPO: policy === "legacy" ? "repo" : repo,
      INPUT_WORKDIR: temp,
      INPUT_SOURCE_MODE: "local_copy",
      INPUT_SOURCE_IMPORT_POLICY: policy,
      INPUT_WORKFLOW_ENV: "SAFE_FIXTURE=1",
      INPUT_RUNTIME_FILE_MAP: marker + "=>marker",
      INPUT_APPLICATION_IMAGE_PROVIDER: "ghcr",
      INPUT_DRY_RUN: "false",
      INPUT_SCAN_EVIDENCE_ROOT: inside,
    };
    const result = runPrepare(env);
    assert.equal(result.status, 0, result.stderr);
    const prepared = parseGithubOutput(await readFile(output, "utf8"));
    const dir = prepared["input-dir"];
    assert.equal(path.dirname(dir), safe);
    assert.equal((await stat(dir)).mode & 0o777, 0o700);
    dirs.add(dir);
    for (const key of [
      "workflow-env-file",
      "deploy-env-file",
      "release-env-file",
      "runtime-files",
    ])
      assert.equal(path.dirname(prepared[key]), dir);
    assert.equal(
      await readFile(path.join(prepared["runtime-files"], "marker"), "utf8"),
      "fixture only",
    );
    assert.deepEqual(await readdir(inside), []);
    assert.ok(prepared["probe-args"]);
    assert.ok(!prepared["scan-evidence-dir"]);
    // Explicit private inputs inside the imported tree must fail even through an alias.
    const denied = runPrepare({ ...env, INPUT_RUNTIME_FILES: alias });
    assert.notEqual(denied.status, 0);
    assert.match(denied.stderr, /outside imported source/);
    assert.deepEqual(await readdir(inside), []);
  }
  assert.equal(dirs.size, 2);
});

test("prepare workflow writes deploy env, runtime files, and Dagger args", async () => {
  const tempDir = mkdtempSync(path.join(tmpdir(), "rush-delivery-action-"));
  const outputPath = path.join(tempDir, "github-output");
  const sourceCredential = path.join(tempDir, "gha-creds.json");
  const sourceExecutable = path.join(tempDir, "deploy-helper.sh");
  const deployEnvFile = path.join(tempDir, "base.env");

  writeFileSync(sourceCredential, '{"ok":true}\n');
  writeFileSync(sourceExecutable, "#!/usr/bin/env bash\nexit 0\n");
  chmodSync(sourceExecutable, 0o755);
  writeFileSync(deployEnvFile, "BASE_VALUE=from-file\n");

  const result = runPrepare({
    GITHUB_ACTION_PATH: repoRoot,
    GITHUB_ACTOR: "octocat",
    GITHUB_OUTPUT: outputPath,
    GITHUB_REF: "refs/heads/main",
    GITHUB_REPOSITORY: "owner/repo",
    GITHUB_SERVER_URL: "https://github.example",
    GITHUB_SHA: "1234567890abcdef1234567890abcdef12345678",
    GITHUB_WORKSPACE: "/home/runner/work/repo/repo",
    INPUT_ARTIFACT_PREFIX: "artifact",
    INPUT_APPLICATION_IMAGE_PROVIDER: "release",
    INPUT_DEPLOY_ENV:
      "GCP_PROJECT_ID=test-project\nCLOUD_RUN_REGION=us-central1",
    INPUT_DEPLOY_ENV_FILE: deployEnvFile,
    INPUT_DEPLOY_TAG_PREFIX: "deploy/prod",
    INPUT_DOCKER_SOCKET: "",
    INPUT_DRY_RUN: "false",
    INPUT_ENVIRONMENT: "prod",
    INPUT_EVENT_NAME: "workflow_call",
    INPUT_FORCE_TARGETS_JSON: '["server"]',
    INPUT_INCLUDE_GITHUB_ENV: "true",
    INPUT_MODULE: "",
    INPUT_PR_BASE_SHA: "",
    INPUT_RUNTIME_FILE_MAP: `${sourceCredential}=>gcp-credentials.json\n${sourceExecutable}=>bin/deploy-helper.sh\n=>ignored.json`,
    INPUT_RUNTIME_FILES: "",
    INPUT_RUSH_CACHE_POLICY: "lazy",
    INPUT_RUSH_CACHE_PROVIDER: "github",
    INPUT_SOURCE_AUTH_TOKEN_ENV: "GITHUB_TOKEN",
    INPUT_SOURCE_AUTH_USERNAME: "",
    INPUT_SOURCE_MODE: "git",
    INPUT_SOURCE_REF: "",
    INPUT_SOURCE_REPOSITORY_URL: "",
    INPUT_TOOLCHAIN_IMAGE_POLICY: "lazy",
    INPUT_TOOLCHAIN_IMAGE_PROVIDER: "github",
    RD_GITHUB_API_URL: "https://api.github.example",
    RD_GITHUB_TOKEN: "token-value",
    RUNNER_TEMP: tempDir,
  });

  assert.equal(result.status, 0, result.stderr);

  const outputs = parseGithubOutput(await readFile(outputPath, "utf8"));
  assert.equal(outputs.module, repoRoot);
  assert.match(outputs.args, /^workflow /);
  assert.match(
    outputs.args,
    /--git-sha=1234567890abcdef1234567890abcdef12345678/,
  );
  assert.match(outputs.args, /--dry-run=false/);
  assert.match(outputs.args, /--release-targets-json=/);
  assert.match(outputs.args, /--application-image-provider=release/);
  assert.doesNotMatch(outputs.args, /--scan-evidence-socket=/);
  assert.match(outputs.args, /--require-scan-evidence=true/);
  assert.match(outputs["probe-args"], /^workflow-needs-scan-evidence /);
  assert.ok(!outputs["scan-evidence-dir"]);
  assert.ok(!outputs["scan-evidence-ipc"]);
  assert.match(outputs.args, /--workflow-env-file=/);
  assert.match(outputs.args, /--source-mode=git/);
  assert.match(
    outputs.args,
    /--source-repository-url=https:\/\/github\.example\/owner\/repo\.git/,
  );
  assert.match(outputs.args, /--source-auth-token-env=GITHUB_TOKEN/);
  assert.doesNotMatch(outputs.args, /--docker-socket=/);

  const deployEnv = await readFile(outputs["deploy-env-file"], "utf8");
  assert.match(deployEnv, /BASE_VALUE=from-file/);
  assert.match(deployEnv, /GCP_PROJECT_ID=test-project/);

  const workflowEnv = await readFile(outputs["workflow-env-file"], "utf8");
  assert.match(workflowEnv, /GITHUB_ACTOR=octocat/);
  assert.match(workflowEnv, /GITHUB_REPOSITORY=owner\/repo/);
  assert.match(workflowEnv, /GITHUB_API_URL=https:\/\/api\.github\.example/);
  assert.match(workflowEnv, /GITHUB_TOKEN=token-value/);

  const releaseEnv = await readFile(outputs["release-env-file"], "utf8");
  assert.equal(releaseEnv, "");

  for (const envFile of [
    outputs["workflow-env-file"],
    outputs["deploy-env-file"],
    outputs["release-env-file"],
  ]) {
    assert.equal((await stat(envFile)).mode & 0o777, 0o600);
  }

  const copiedRuntimeCredential = path.join(
    outputs["runtime-files"],
    "gcp-credentials.json",
  );
  assert.equal(
    await readFile(copiedRuntimeCredential, "utf8"),
    '{"ok":true}\n',
  );
  assert.equal((await stat(copiedRuntimeCredential)).mode & 0o777, 0o600);
  assert.equal(
    (await stat(path.join(outputs["runtime-files"], "bin/deploy-helper.sh")))
      .mode & 0o777,
    0o700,
  );
  assert.equal((await stat(outputs["runtime-files"])).mode & 0o777, 0o700);

  await assert.rejects(
    stat(path.join(outputs["runtime-files"], "ignored.json")),
  );

  await rm(tempDir, { force: true, recursive: true });
});

test("prepare workflow passes release targets and release env for composed workflow", async () => {
  const tempDir = mkdtempSync(path.join(tmpdir(), "rush-delivery-action-"));
  const outputPath = path.join(tempDir, "github-output");

  const result = runPrepare({
    GITHUB_ACTION_PATH: repoRoot,
    GITHUB_OUTPUT: outputPath,
    GITHUB_REF: "refs/heads/main",
    GITHUB_REPOSITORY: "owner/repo",
    GITHUB_SERVER_URL: "https://github.example",
    GITHUB_SHA: "1234567890abcdef1234567890abcdef12345678",
    INPUT_DRY_RUN: "false",
    INPUT_INCLUDE_GITHUB_ENV: "true",
    INPUT_RELEASE_ENV: "NPM_TOKEN=npm-token",
    INPUT_RELEASE_TARGETS_JSON: '["npm"]',
    INPUT_SOURCE_AUTH_TOKEN_ENV: "GITHUB_TOKEN",
    INPUT_SOURCE_MODE: "git",
    INPUT_WORKFLOW_ENV: "SHARED_VALUE=yes",
    RD_GITHUB_API_URL: "https://api.github.example",
    RD_GITHUB_TOKEN: "token-value",
    RUNNER_TEMP: tempDir,
  });

  assert.equal(result.status, 0, result.stderr);

  const outputs = parseGithubOutput(await readFile(outputPath, "utf8"));
  assert.match(outputs.args, /^workflow /);
  assert.match(outputs.args, /--release-targets-json=/);
  assert.match(outputs.args, /npm/);
  assert.match(outputs.args, /--workflow-env-file=/);
  assert.match(outputs.args, /--release-env-file=/);

  const workflowEnv = await readFile(outputs["workflow-env-file"], "utf8");
  assert.match(workflowEnv, /SHARED_VALUE=yes/);
  assert.match(workflowEnv, /GITHUB_TOKEN=token-value/);

  const releaseEnv = await readFile(outputs["release-env-file"], "utf8");
  assert.match(releaseEnv, /NPM_TOKEN=npm-token/);
  assert.doesNotMatch(releaseEnv, /GITHUB_TOKEN=token-value/);

  await rm(tempDir, { force: true, recursive: true });
});

test("prepare release-packages entrypoint writes release env and Dagger args", async () => {
  const tempDir = mkdtempSync(path.join(tmpdir(), "rush-delivery-action-"));
  const outputPath = path.join(tempDir, "github-output");
  const releaseEnvFile = path.join(tempDir, "release.env");

  writeFileSync(releaseEnvFile, "NPM_TOKEN=from-file\n");

  const result = runPrepare({
    GITHUB_ACTION_PATH: repoRoot,
    GITHUB_ACTOR: "octocat",
    GITHUB_OUTPUT: outputPath,
    GITHUB_REF: "refs/heads/main",
    GITHUB_REPOSITORY: "owner/repo",
    GITHUB_SERVER_URL: "https://github.example",
    GITHUB_SHA: "1234567890abcdef1234567890abcdef12345678",
    GITHUB_WORKSPACE: "/home/runner/work/repo/repo",
    INPUT_DRY_RUN: "false",
    INPUT_ENTRYPOINT: "release-packages",
    INPUT_INCLUDE_GITHUB_ENV: "true",
    INPUT_RELEASE_ENV: "EXTRA_RELEASE_VALUE=yes",
    INPUT_RELEASE_ENV_FILE: releaseEnvFile,
    INPUT_RUSH_CACHE_PROVIDER: "github",
    INPUT_SOURCE_AUTH_TOKEN_ENV: "GITHUB_TOKEN",
    INPUT_SOURCE_MODE: "git",
    INPUT_TOOLCHAIN_IMAGE_PROVIDER: "github",
    RD_GITHUB_API_URL: "https://api.github.example",
    RD_GITHUB_TOKEN: "token-value",
    RUNNER_TEMP: tempDir,
  });

  assert.equal(result.status, 0, result.stderr);

  const outputs = parseGithubOutput(await readFile(outputPath, "utf8"));
  assert.match(outputs.args, /^release-packages /);
  assert.ok(!outputs["probe-args"]);
  assert.match(
    outputs.args,
    /--git-sha=1234567890abcdef1234567890abcdef12345678/,
  );
  assert.match(outputs.args, /--dry-run=false/);
  assert.match(outputs.args, /--release-env-file=/);
  assert.match(outputs.args, /--toolchain-image-provider=github/);
  assert.match(outputs.args, /--toolchain-image-policy=lazy/);
  assert.match(outputs.args, /--rush-cache-provider=github/);
  assert.match(outputs.args, /--rush-cache-policy=lazy/);
  assert.match(outputs.args, /--source-mode=git/);
  assert.match(
    outputs.args,
    /--source-repository-url=https:\/\/github\.example\/owner\/repo\.git/,
  );
  assert.match(outputs.args, /--source-ref=refs\/heads\/main/);
  assert.match(outputs.args, /--source-auth-token-env=GITHUB_TOKEN/);
  assert.doesNotMatch(outputs.args, /--deploy-env-file=/);
  assert.doesNotMatch(outputs.args, /--runtime-files=/);

  const releaseEnv = await readFile(outputs["release-env-file"], "utf8");
  assert.match(releaseEnv, /NPM_TOKEN=from-file/);
  assert.match(releaseEnv, /EXTRA_RELEASE_VALUE=yes/);
  assert.match(releaseEnv, /GITHUB_TOKEN=token-value/);

  await rm(tempDir, { force: true, recursive: true });
});

test("prepare validate entrypoint writes source-aware Dagger args", async () => {
  const tempDir = mkdtempSync(path.join(tmpdir(), "rush-delivery-action-"));
  const outputPath = path.join(tempDir, "github-output");

  const result = runPrepare({
    GITHUB_ACTION_PATH: repoRoot,
    GITHUB_ACTOR: "octocat",
    GITHUB_EVENT_NAME: "pull_request",
    GITHUB_OUTPUT: outputPath,
    GITHUB_REF: "refs/pull/7/merge",
    GITHUB_REPOSITORY: "owner/repo",
    GITHUB_SERVER_URL: "https://github.example",
    GITHUB_SHA: "1234567890abcdef1234567890abcdef12345678",
    GITHUB_WORKSPACE: "/home/runner/work/repo/repo",
    INPUT_ENTRYPOINT: "validate",
    INPUT_EVENT_NAME: "",
    INPUT_INCLUDE_GITHUB_ENV: "true",
    INPUT_PR_BASE_SHA: "",
    INPUT_SOURCE_AUTH_TOKEN_ENV: "GITHUB_TOKEN",
    INPUT_SOURCE_MODE: "git",
    INPUT_SOURCE_REF: "",
    INPUT_SOURCE_REPOSITORY_URL: "",
    INPUT_TOOLCHAIN_IMAGE_PROVIDER: "github",
    INPUT_RUSH_CACHE_PROVIDER: "github",
    INPUT_VALIDATE_TARGETS_JSON: '["api-contract"]',
    RD_GITHUB_API_URL: "https://api.github.example",
    RD_GITHUB_TOKEN: "token-value",
    RD_PR_BASE_SHA: "abcdefabcdefabcdefabcdefabcdefabcdefabcd",
    RUNNER_TEMP: tempDir,
  });

  assert.equal(result.status, 0, result.stderr);

  const outputs = parseGithubOutput(await readFile(outputPath, "utf8"));
  assert.match(outputs.args, /^validate /);
  assert.ok(!outputs["probe-args"]);
  assert.match(
    outputs.args,
    /--git-sha=1234567890abcdef1234567890abcdef12345678/,
  );
  assert.match(outputs.args, /--event-name=pull_request/);
  assert.match(
    outputs.args,
    /--pr-base-sha=abcdefabcdefabcdefabcdefabcdefabcdefabcd/,
  );
  assert.match(outputs.args, /--validate-targets-json=/);
  assert.match(outputs.args, /api-contract/);
  assert.match(outputs.args, /--deploy-env-file=/);
  assert.match(outputs.args, /--toolchain-image-provider=github/);
  assert.match(outputs.args, /--toolchain-image-policy=pull-or-build/);
  assert.match(outputs.args, /--rush-cache-provider=github/);
  assert.match(outputs.args, /--rush-cache-policy=pull-or-build/);
  assert.match(outputs.args, /--source-mode=git/);
  assert.match(
    outputs.args,
    /--source-repository-url=https:\/\/github\.example\/owner\/repo\.git/,
  );
  assert.match(outputs.args, /--source-ref=refs\/pull\/7\/merge/);
  assert.match(outputs.args, /--source-auth-token-env=GITHUB_TOKEN/);
  assert.doesNotMatch(outputs.args, /--dry-run=/);
  assert.doesNotMatch(outputs.args, /--runtime-files=/);

  const deployEnv = await readFile(outputs["deploy-env-file"], "utf8");
  assert.match(deployEnv, /GITHUB_TOKEN=token-value/);

  await rm(tempDir, { force: true, recursive: true });
});

test("prepare workflow rejects runtime file destinations that escape the bundle", async () => {
  const tempDir = mkdtempSync(path.join(tmpdir(), "rush-delivery-action-"));
  const outputPath = path.join(tempDir, "github-output");
  const sourceCredential = path.join(tempDir, "gha-creds.json");
  await mkdir(tempDir, { recursive: true });
  writeFileSync(sourceCredential, "{}\n");

  const result = runPrepare({
    GITHUB_ACTION_PATH: repoRoot,
    GITHUB_OUTPUT: outputPath,
    GITHUB_REF: "refs/heads/main",
    GITHUB_REPOSITORY: "owner/repo",
    GITHUB_SERVER_URL: "https://github.example",
    GITHUB_SHA: "1234567890abcdef1234567890abcdef12345678",
    INPUT_RUNTIME_FILE_MAP: `${sourceCredential}=>../gcp-credentials.json`,
    RD_GITHUB_TOKEN: "token-value",
    RUNNER_TEMP: tempDir,
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /must stay inside runtime-files/);

  await rm(tempDir, { force: true, recursive: true });
});

test("Action probes the same Git, bounded or legacy selection and attaches a receiver only on true", async (t) => {
  for (const mode of ["git", "bounded", "legacy"] as const) {
    await t.test(mode, async (t) => {
      const temp = mkdtempSync(path.join(tmpdir(), "rd-action-probe-"));
      t.after(() => rm(temp, { recursive: true, force: true }));
      const repo = path.join(temp, "checkout with spaces");
      const storage = path.join(temp, "storage");
      await Promise.all([
        mkdir(storage),
        mkdir(path.join(repo, ".dagger"), { recursive: true }),
        mkdir(path.join(repo, ".git"), { recursive: true }),
      ]);
      writeFileSync(path.join(repo, "rush.json"), "{}\n");
      writeFileSync(
        path.join(repo, ".dagger/source-import.ignore"),
        "private.generated\n",
      );
      const prepareOutput = path.join(temp, "prepare-output");
      const env: Record<string, string> = {
        GITHUB_ACTION_PATH: repoRoot,
        GITHUB_OUTPUT: prepareOutput,
        GITHUB_WORKSPACE: repo,
        GITHUB_SHA: "1234567890abcdef1234567890abcdef12345678",
        RUNNER_TEMP: temp,
        INPUT_APPLICATION_IMAGE_PROVIDER: "private",
        INPUT_DRY_RUN: "false",
        INPUT_EVENT_NAME: "workflow_call",
        INPUT_FORCE_TARGETS_JSON: '["server"]',
        INPUT_EXTRA_ARGS: "--environment=trusted",
        INPUT_DEPLOY_TAG_PREFIX: "custom/tag",
        INPUT_SOURCE_MODE: mode === "git" ? "git" : "local_copy",
        INPUT_SOURCE_IMPORT_POLICY: mode === "legacy" ? "legacy" : "bounded",
        INPUT_SCAN_EVIDENCE_ROOT: repo,
        INPUT_WORKFLOW_ENV: "PRIVATE_SENTINEL=synthetic-only",
        ...(mode === "git"
          ? {
              INPUT_SOURCE_REPOSITORY_URL: "https://git.example/owner/repo.git",
              INPUT_SOURCE_REF: "refs/heads/main",
            }
          : { INPUT_REPO: repo }),
      };
      const prep = runPrepare(env);
      assert.equal(prep.status, 0, prep.stderr);
      const outputs = parseGithubOutput(await readFile(prepareOutput, "utf8"));
      const shell = mode === "bounded";
      assert.equal(outputs.verb, shell ? "shell" : "call");
      const argsText = (value: string) =>
        shell ? readFile(value, "utf8") : value;
      const workflow = await argsText(outputs.args);
      const probe = await argsText(outputs["probe-args"]);
      assert.match(workflow, /--require-scan-evidence=true/u);
      // Shell literals keep their quotes; Git/legacy args use Bash %q. Both
      // cold and hot paths must bind the same inputs and trusted extras.
      assert.equal(
        probe,
        workflow
          .replace(/\bworkflow (?=.)/u, "workflow-needs-scan-evidence ")
          .replace(/ '?--require-scan-evidence=true'?/u, ""),
      );
      if (shell) {
        assert.match(
          probe,
          /local-source --repo=\$repo \| workflow-needs-scan-evidence/u,
        );
        assert.match(probe, /--exclude='private\.generated'/u);
      }
      if (mode === "git") {
        assert.match(
          probe,
          /--source-repository-url=https:\/\/git\.example\/owner\/repo\.git/u,
        );
        assert.doesNotMatch(probe, /--repo=/u);
      }
      assert.ok(!outputs["scan-evidence-dir"] && !outputs["scan-evidence-ipc"]);

      async function attach(id: string, value: string, root: string) {
        const outputPath = path.join(temp, id);
        writeFileSync(outputPath, "");
        const proc = runPrepare(
          {
            GITHUB_ACTION_PATH: repoRoot,
            GITHUB_WORKSPACE: repo,
            RUNNER_TEMP: temp,
            GITHUB_OUTPUT: outputPath,
            INPUT_REPO: env.INPUT_REPO ?? "",
            INPUT_RUNTIME_FILES: outputs["runtime-files"],
            INPUT_SCAN_EVIDENCE_ROOT: root,
            RD_NEEDS_EVIDENCE: value,
            RD_WORKFLOW_VERB: outputs.verb,
            RD_WORKFLOW_ARGS: outputs.args,
            RD_INPUT_DIR: outputs["input-dir"],
          },
          "--attach-scan-evidence",
        );
        return {
          proc,
          attached: parseGithubOutput(await readFile(outputPath, "utf8")),
        };
      }

      const no = await attach("no", "false\n", repo);
      assert.equal(no.proc.status, 0, no.proc.stderr);
      assert.ok(
        !no.attached["scan-evidence-dir"] && !no.attached["scan-evidence-ipc"],
      );
      assert.equal(await argsText(no.attached.args || outputs.args), workflow);
      assert.ok(
        !(await readdir(repo)).some((name) => name.startsWith("rd-scan.")),
      );
      const denied = await attach("denied", "true", repo);
      assert.notEqual(denied.proc.status, 0);
      assert.match(denied.proc.stderr, /outside .*source/u);
      assert.ok(!denied.attached["scan-evidence-dir"]);

      const { proc, attached } = await attach("yes", "true\n", storage);
      const ipc = attached["scan-evidence-ipc"];
      if (ipc) {
        assert.match(ipc, /^\/tmp\/rd-ipc\.[A-Za-z0-9]{8}$/u);
        t.after(() => rm(ipc, { recursive: true, force: true }));
      }
      assert.equal(proc.status, 0, proc.stderr);
      const durable = attached["scan-evidence-dir"];
      assert.equal(path.dirname(durable), storage);
      assert.equal((await stat(durable)).mode & 0o777, 0o700);
      assert.notEqual(ipc, durable);
      const socket = path.join(ipc, "sink.sock");
      assert.ok((await stat(socket)).isSocket());
      const actual = await argsText(attached.args);
      assert.equal(actual.split("--scan-evidence-socket=").length, 2);
      assert.ok(actual.includes(socket));
      assert.doesNotMatch(actual, /workflow-needs-scan-evidence/u);
      assert.match(actual, /--require-scan-evidence=true/u);
      assert.doesNotMatch(actual, /synthetic-only/u);
      assert.match(
        await readFile(outputs["workflow-env-file"], "utf8"),
        /PRIVATE_SENTINEL=synthetic-only/u,
      );
    });
  }
});

test("Action refuses evidence storage inside source or runtime inputs relative to the CLI workdir", async (t) => {
  const temp = mkdtempSync(path.join(tmpdir(), "rd-action-workdir-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const repo = path.join(temp, "workdir", "consumer");
  await mkdir(repo, { recursive: true });
  for (const input of ["INPUT_REPO", "INPUT_RUNTIME_FILES"]) {
    const result = runPrepare(
      {
        GITHUB_WORKSPACE: path.join(temp, "checkout"),
        INPUT_SCAN_EVIDENCE_ROOT: repo,
        [input]: "consumer",
        INPUT_WORKDIR: path.dirname(repo),
        RD_NEEDS_EVIDENCE: "true",
        RD_WORKFLOW_VERB: "call",
        RD_WORKFLOW_ARGS: "workflow",
      },
      "--attach-scan-evidence",
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /outside .*source/u);
    assert.deepEqual(await readdir(repo), []);
  }
});

test("Action fails closed on malformed or missing selection output without disclosing it", async (t) => {
  const temp = mkdtempSync(path.join(tmpdir(), "rd-action-decision-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  for (const value of [
    undefined,
    "",
    "TRUE",
    " true",
    "false\nprivate-sentinel",
    "true false",
  ]) {
    const output = path.join(temp, "output");
    writeFileSync(output, "");
    const result = runPrepare(
      {
        GITHUB_ACTION_PATH: repoRoot,
        GITHUB_OUTPUT: output,
        GITHUB_WORKSPACE: temp,
        RUNNER_TEMP: temp,
        INPUT_SCAN_EVIDENCE_ROOT: temp,
        RD_WORKFLOW_VERB: "call",
        RD_WORKFLOW_ARGS: "workflow --git-sha=local",
        ...(value === undefined ? {} : { RD_NEEDS_EVIDENCE: value }),
      },
      "--attach-scan-evidence",
    );
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.stderr + result.stdout, /private-sentinel/u);
    assert.ok(
      !parseGithubOutput(await readFile(output, "utf8"))["scan-evidence-dir"],
    );
  }
  assert.ok(!(await readdir(temp)).some((name) => name.startsWith("rd-scan.")));
});

test("Action preserves a caller-owned socket; dry-run and provider-off use no probe", async (t) => {
  const temp = mkdtempSync(path.join(tmpdir(), "rd-action-bypass-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const cases: Record<string, Record<string, string>> = {
    supplied: {
      INPUT_EXTRA_ARGS: "--scan-evidence-socket=/caller/private.sock",
    },
    dry: { INPUT_DRY_RUN: "true" },
    off: { INPUT_APPLICATION_IMAGE_PROVIDER: "off" },
  };
  for (const [label, extras] of Object.entries(cases)) {
    const output = path.join(temp, label);
    const result = runPrepare({
      GITHUB_ACTION_PATH: repoRoot,
      GITHUB_OUTPUT: output,
      GITHUB_WORKSPACE: temp,
      RUNNER_TEMP: temp,
      GITHUB_SHA: "1234567890abcdef1234567890abcdef12345678",
      INPUT_SOURCE_MODE: "git",
      INPUT_SCAN_EVIDENCE_ROOT: temp,
      INPUT_APPLICATION_IMAGE_PROVIDER: "private",
      INPUT_DRY_RUN: "false",
      ...extras,
    });
    assert.equal(result.status, 0, result.stderr);
    const prepared = parseGithubOutput(await readFile(output, "utf8"));
    assert.ok(!prepared["scan-evidence-dir"] && !prepared["scan-evidence-ipc"]);
    if (label === "supplied") {
      assert.match(
        prepared.args,
        /--scan-evidence-socket=\/caller\/private\.sock/u,
      );
      if (prepared["probe-args"])
        assert.match(
          prepared["probe-args"],
          /--scan-evidence-socket=\/caller\/private\.sock/u,
        );
    } else {
      assert.ok(!prepared["probe-args"]);
      assert.doesNotMatch(prepared.args, /--scan-evidence-socket=/u);
    }
  }
});
