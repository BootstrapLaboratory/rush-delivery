import assert from "node:assert/strict";
import { execFileSync, spawnSync, execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { requireCandidateHost } from "./lib/candidate-host.mjs";

requireCandidateHost();
const root = fileURLToPath(new URL("../../", import.meta.url));
const builder = fileURLToPath(
  new URL("build-oci-v081-matrix-fixture.mjs", import.meta.url),
);
const run = promisify(execFile);
const managed = "control-plane-api";
const worker = "matrix-worker";
const later = "matrix-later";
const manifestPath = ".dagger/runtime/package-manifest.json";
const planPath = "ci/oci-plan.json";
const example = "examples/oci-application-image-rush-repo";
const scratch = await mkdtemp(path.join(tmpdir(), "rd-package-only-managed."));
const json = JSON.stringify;
const read = (dir, file) => readFile(path.join(dir, file), "utf8");
const npmMetadataPath = ".dagger/release/npm.yaml";
const readNpmMetadata = () =>
  read(root, `test/fixtures/rush-repo/${npmMetadataPath}`);
async function addNpmMetadata(repo) {
  await mkdir(path.join(repo, ".dagger/release"));
  await writeFile(path.join(repo, npmMetadataPath), await readNpmMetadata());
  const npmrc = "common/config/rush/.npmrc-publish";
  await writeFile(
    path.join(repo, npmrc),
    await read(root, `test/fixtures/rush-repo/${npmrc}`),
  );
}

// Keep source snapshots alive until every invocation of a group has settled.
async function all(actions) {
  const settled = await Promise.allSettled(actions);
  return settled.map((result) => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  });
}
const groups = {
  detect: detectAndProbe,
  legacy: oldSurface,
  managed: managedBoundary,
  artifacts: legacyArtifactKinds,
};
const waiting = [];
let active = 0;
async function limitCall(action) {
  if (active >= 6) await new Promise((resolve) => waiting.push(resolve));
  else active++;
  try {
    return await action();
  } finally {
    const wake = waiting.shift();
    if (wake) wake();
    else active--;
  }
}
const git = (repo, ...args) =>
  execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
const gitCommit = (repo, message) => {
  git(repo, "add", ".");
  git(
    repo,
    "-c",
    "user.name=OCI Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "-c",
    "core.hooksPath=/dev/null",
    "commit",
    "-qm",
    message,
  );
  return git(repo, "rev-parse", "HEAD");
};

async function fixture(name, mode) {
  const dir = path.join(scratch, name);
  await mkdir(dir);
  const archive = execFileSync("git", ["archive", "v0.10.2", example], {
    cwd: root,
  });
  const unpack = spawnSync("tar", ["-x", "--strip-components=2", "-C", dir], {
    input: archive,
  });
  assert.equal(unpack.status, 0, "could not unpack released fixture");
  if (mode) execFileSync(process.execPath, [builder, mode, dir]);
  return dir;
}

async function dagger(repo, command, args, expected) {
  const flags = [
    "--progress=plain",
    "-m",
    root,
    "call",
    command,
    `--repo=${repo}`,
    ...args,
  ];
  try {
    const result = await limitCall(() =>
      run("dagger", flags, {
        cwd: root,
        env: { ...process.env, NO_COLOR: "1", DAGGER_NO_NAG: "1" },
        timeout: 240_000,
        maxBuffer: 8 * 1024 * 1024,
      }),
    );
    assert.equal(
      expected,
      undefined,
      `unexpected success: ${command}: ${expected}`,
    );
    return result;
  } catch (error) {
    if (
      !expected ||
      typeof error.stderr !== "string" ||
      !error.stderr.includes(expected)
    )
      throw error;
    assert.doesNotMatch(
      error.stderr,
      /\[build\] Rush targets:|\[package\] (?:control-plane-api|matrix-worker):|\[deploy-release\] wave |MATRIX_FILESYSTEM_DEPLOY_OK|OCI publication boundary/,
    );
    return error;
  }
}

async function detectAndProbe() {
  const repo = await fixture("detect", "mixed-package-only-opt-in");
  git(repo, "init", "-q");
  const base = gitCommit(repo, "base with mixed metadata");
  git(repo, "tag", "deploy/prod/control-plane-api", base);
  await writeFile(
    path.join(repo, "apps/matrix-worker/src/payload.txt"),
    "worker-only change\n",
  );
  const head = gitCommit(repo, "change worker only");
  const detects = [
    {
      args: ["--event-name=pull_request", `--pr-base-sha=${base}`],
      mode: "pull_request",
      deploy: [],
      validate: [worker],
    },
    { args: [], mode: "release", deploy: [], validate: [] },
    {
      args: ["--deploy-tag-prefix=deploy/uninitialized"],
      mode: "release",
      deploy: [managed],
      validate: [],
    },
    {
      args: [
        "--event-name=workflow_call",
        `--force-targets-json=${json([managed])}`,
      ],
      mode: "release",
      deploy: [managed],
      validate: [],
    },
  ];
  // The PR control proves Rush still sees the worker-only change. The push
  // control catches accidentally ignoring an existing deploy tag.
  await all(
    detects.map(async ({ args, mode, deploy, validate }) => {
      const result = JSON.parse((await dagger(repo, "detect", args)).stdout);
      assert.equal(result.mode, mode);
      assert.deepEqual(result.deploy_targets, deploy);
      assert.deepEqual(result.validate_targets, validate);
      assert.deepEqual(Object.keys(result.affected_projects_by_deploy_target), [
        managed,
      ]);
    }),
  );
  const forced = `--force-targets-json=${json([managed, worker])}`;
  const workflow = [`--git-sha=${head}`, "--application-image-provider=ghcr"];
  await all([
    dagger(
      repo,
      "detect",
      [forced],
      'Unsupported forced target "matrix-worker"',
    ),
    dagger(
      repo,
      "workflow",
      [...workflow, forced],
      'Unsupported forced target "matrix-worker"',
    ),
    dagger(
      repo,
      "workflow-needs-scan-evidence",
      [...workflow, "--dry-run=false", forced],
      'Unsupported forced target "matrix-worker"',
    ),
    ...[false, true].map(async (selected) => {
      const flags = selected
        ? ["--deploy-tag-prefix=deploy/uninitialized"]
        : [];
      const result = await dagger(repo, "workflow-needs-scan-evidence", [
        ...workflow,
        "--dry-run=false",
        ...flags,
      ]);
      assert.equal(result.stdout.trim(), String(selected));
    }),
  ]);
  console.log(
    "Verified PR, push, deploy-tag, forced selection and the live evidence probe.",
  );
}

async function oldSurface() {
  const repo = await fixture("old");
  git(repo, "init", "-q");
  const sha = gitCommit(repo, "unchanged published example");
  const plan = `--ci-plan-file=${path.join(repo, planPath)}`;
  const revision = `--git-sha=${sha}`;
  const filename = `--package-manifest-file=${path.join(scratch, "old-manifest.json")}`;
  const built = path.join(scratch, "old-built");
  const exportDir = (dir) => ["export", `--path=${dir}`];
  const manifest = ["file", `--path=${manifestPath}`, "contents"];
  const empty = {
    ...JSON.parse(await read(repo, planPath)),
    deploy_targets: [],
  };
  await writeFile(path.join(scratch, "empty.json"), json(empty));
  const emptyPlan = `--ci-plan-file=${path.join(scratch, "empty.json")}`;
  const [
    combined,
    workflow,
    ,
    emptyBuild,
    emptyPackage,
    emptyCombined,
    emptyDeploy,
  ] = await all([
    dagger(repo, "build-and-package-deploy-targets", [
      plan,
      revision,
      "--dry-run=true",
      ...manifest,
    ]),
    dagger(repo, "workflow", [revision]),
    dagger(repo, "build-deploy-targets", [plan, ...exportDir(built)]),
    dagger(repo, "build-deploy-targets", [
      emptyPlan,
      "exists",
      "--path=apps/control-plane-api/dist",
    ]),
    dagger(repo, "package-deploy-targets", [emptyPlan, ...manifest]),
    dagger(repo, "build-and-package-deploy-targets", [emptyPlan, ...manifest]),
    dagger(repo, "deploy-release", [revision]),
  ]);
  assert.equal(emptyBuild.stdout.trim(), "false");
  for (const result of [emptyPackage, emptyCombined])
    assert.deepEqual(JSON.parse(result.stdout), { artifacts: {} });
  assert.deepEqual(JSON.parse(emptyDeploy.stdout).results, []);
  const packaged = await dagger(built, "package-deploy-targets", [
    plan,
    revision,
    ...manifest,
  ]);
  assert.deepEqual(JSON.parse(packaged.stdout), JSON.parse(combined.stdout));
  assert.deepEqual(Object.keys(JSON.parse(combined.stdout).artifacts), [
    managed,
  ]);
  assert.equal(
    JSON.parse(combined.stdout).artifacts[managed].status,
    "planned",
  );
  await writeFile(path.join(scratch, "old-manifest.json"), combined.stdout);
  const direct = await dagger(built, "deploy-release", [
    revision,
    filename,
    `--release-targets-json=${json([managed])}`,
  ]);
  for (const result of [workflow, direct]) {
    const response = JSON.parse(result.stdout);
    assert.deepEqual(response.plan.selectedTargets, [managed]);
    assert.deepEqual(
      response.results.map(({ target, artifactKind, status }) => [
        target,
        artifactKind,
        status,
      ]),
      [[managed, "oci_image", "success"]],
    );
    assert.match(response.results[0].output, /package_artifact_status=planned/);
  }
  console.log(
    "Verified unchanged managed workflow, split/combined handoff, direct Deploy planning and empty plans.",
  );
}

async function managedBoundary() {
  const repo = await fixture("filesystem", "mixed-package-only-filesystem");
  git(repo, "init", "-q");
  const sha = gitCommit(repo, "mixed repo with a managed filesystem artifact");
  const revision = `--git-sha=${sha}`;
  const common = [
    revision,
    "--application-image-provider=ghcr",
    "--dry-run=false",
  ];
  const before = git(repo, "show-ref", "--head");
  const orderedRepo = await fixture("ordered", "mixed-package-only-ordered");
  await addNpmMetadata(orderedRepo);
  const selected = (list) => `--targets-json=${json(list)}`;
  const manifest = ["file", `--path=${manifestPath}`, "contents"];
  const planned = (label) => path.join(scratch, label);
  const badPlans = await all(
    [[worker], [managed, worker]].map(async (targets, index) => {
      const file = planned(`ineligible-${index}.json`);
      await writeFile(
        file,
        json({
          ...JSON.parse(await read(repo, planPath)),
          deploy_targets: targets,
        }),
      );
      return `--ci-plan-file=${file}`;
    }),
  );
  await all(
    badPlans.map(async (plan) => {
      await all(
        [
          "build-deploy-targets",
          "package-deploy-targets",
          "build-and-package-deploy-targets",
        ].map((command) =>
          dagger(
            repo,
            command,
            [plan, "sync"],
            'only managed targets in services mesh; "matrix-worker" is not one',
          ),
        ),
      );
    }),
  );
  await all(
    [
      [[], 'required flag(s) "targets-json" not set'],
      [["--targets-json=[]"], "nonempty array"],
      [["--targets-json={"], "valid JSON"],
      [["--targets-json={}"], "nonempty array"],
      [[selected([""])], "unsafe or invalid"],
      [[selected([worker, worker])], "duplicate target"],
      [[selected(["missing"])], "is not a declared package-only OCI target"],
      [[selected(["../matrix-worker"])], "unsafe or invalid"],
      [[selected(["constructor"])], "unsafe or invalid"],
      [
        [selected([worker, managed])],
        "is not a declared package-only OCI target",
      ],
    ].map(([args, expected]) =>
      dagger(
        repo,
        "build-and-package-oci-artifacts",
        [revision, ...args, "sync"],
        expected,
      ),
    ),
  );
  await dagger(
    repo,
    "build-and-package-oci-artifacts",
    ["--git-sha=ABC", selected([worker]), "sync"],
    "full lowercase Git commit SHA",
  );
  const built = planned("filesystem-built");
  const workerBundle = planned("worker-bundle");
  const [workflow, probe, metadata, , , ...batch] = await all([
    dagger(repo, "workflow", [...common, "--require-scan-evidence=true"]),
    dagger(repo, "workflow-needs-scan-evidence", common),
    dagger(repo, "validate-metadata-contract", []),
    dagger(repo, "build-and-package-deploy-targets", [
      `--ci-plan-file=${path.join(repo, planPath)}`,
      ...common,
      "export",
      `--path=${built}`,
    ]),
    dagger(repo, "build-and-package-oci-artifacts", [
      revision,
      selected([worker]),
      "export",
      `--path=${workerBundle}`,
    ]),
    ...[
      [worker, later],
      [later, worker],
    ].map((list) =>
      dagger(orderedRepo, "build-and-package-oci-artifacts", [
        revision,
        selected(list),
        ...manifest,
      ]),
    ),
  ]);
  assert.equal(probe.stdout.trim(), "false");
  const data = JSON.parse(metadata.stdout);
  assert.deepEqual(data.deploy_targets, [managed]);
  assert.deepEqual(data.package_targets, [managed, worker]);
  const output = JSON.parse(workflow.stdout);
  assert.deepEqual(output.plan.selectedTargets, [managed]);
  assert.match(output.results[0].output, /MATRIX_FILESYSTEM_DEPLOY_OK:/);
  assert.equal(output.results.length, 1);
  const legacy = JSON.parse(await read(built, manifestPath));
  assert.deepEqual(Object.keys(legacy.artifacts), [managed]);
  assert.equal(legacy.artifacts[managed].kind, "directory");
  await assert.rejects(
    read(built, ".dagger/runtime/application-image-credential-capability.json"),
    { code: "ENOENT" },
  );
  await assert.rejects(read(built, "apps/matrix-worker/dist/payload.txt"), {
    code: "ENOENT",
  });
  const workerPlan = JSON.parse(await read(workerBundle, manifestPath));
  assert.deepEqual(Object.keys(workerPlan.artifacts), [worker]);
  assert.equal(workerPlan.artifacts[worker].status, "planned");
  for (const [index, result] of batch.entries()) {
    assert.doesNotMatch(
      result.stderr,
      /\[release-packages\]|\[deploy-release\]|OCI publication boundary/,
    );
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.schema_version, "rush-delivery-package-manifest/v2");
    const order = index === 0 ? [worker, later] : [later, worker];
    assert.deepEqual(Object.keys(parsed.artifacts), order);
    assert.deepEqual(
      Object.values(parsed.artifacts).map(({ image, status }) => [
        image,
        status,
      ]),
      order.map((image) => [image, "planned"]),
    );
  }
  // Use a real successful managed filesystem handoff and a genuine planned
  // package-only entry. A mixed live call must not execute even the valid
  // managed script. No registry or tag capability is available in this test.
  const merged = planned("merged-manifest.json");
  await writeFile(
    merged,
    json({
      ...workerPlan,
      artifacts: { ...legacy.artifacts, ...workerPlan.artifacts },
    }),
  );
  await all(
    [false, true].flatMap((dryRun) =>
      [[worker], [managed, worker]].map((list) =>
        dagger(
          list.length === 1 ? workerBundle : built,
          "deploy-release",
          [
            revision,
            `--release-targets-json=${json(list)}`,
            `--dry-run=${dryRun}`,
            `--package-manifest-file=${list.length === 1 ? path.join(workerBundle, manifestPath) : merged}`,
          ],
          'Unknown release target "matrix-worker" in services mesh.',
        ),
      ),
    ),
  );
  assert.equal(git(repo, "show-ref", "--head"), before);
  console.log(
    "Verified all three raw boundaries, selector rejection, two-image order, filesystem workflow and atomic Deploy refusal.",
  );
}

async function legacyArtifactKinds() {
  const [npm, archive] = await all([fixture("npm"), fixture("archive")]);
  // Mesh-free with real Rush install/lifecycle and the normal non-mutating
  // npm release command. The package is private and no release env is passed.
  await rm(path.join(npm, ".dagger/deploy"), { recursive: true });
  await rm(path.join(npm, ".dagger/package"), { recursive: true });
  await addNpmMetadata(npm);
  git(npm, "init", "-q");
  const sha = gitCommit(npm, "mesh-free npm fixture");
  await writeFile(
    path.join(archive, ".dagger/package/targets/control-plane-api.yaml"),
    "name: control-plane-api\nartifact:\n  kind: rush_deploy_archive\n  output: common/deploy/control-plane-api\n  project: control-plane-api\n  scenario: control-plane-api\n",
  );
  await writeFile(
    path.join(archive, "common/config/rush/deploy-control-plane-api.json"),
    json({ deploymentProjectNames: [managed], includeNpmIgnoreFiles: true }),
  );
  const output = path.join(scratch, "archive-output");
  const [legacyNpm] = await all([
    dagger(npm, "release-packages", [`--git-sha=${sha}`]),
    dagger(archive, "build-and-package-deploy-targets", [
      `--ci-plan-file=${path.join(archive, planPath)}`,
      "--application-image-provider=off",
      "export",
      `--path=${output}`,
    ]),
  ]);
  const npmResult = JSON.parse(legacyNpm.stdout);
  assert.equal(npmResult.dry_run, true);
  assert.equal(npmResult.release_target, "npm");
  assert.equal(npmResult.skipped, undefined);
  const artifact = JSON.parse(await read(output, manifestPath)).artifacts[
    managed
  ];
  assert.deepEqual(artifact, {
    kind: "archive",
    path: "deploy-target-control-plane-api.tgz",
    deploy_path: "common/deploy/control-plane-api",
  });
  const contents = execFileSync(
    "tar",
    [
      "-xOzf",
      path.join(output, artifact.path),
      "control-plane-api/apps/control-plane-api/dist/payload.txt",
    ],
    { encoding: "utf8" },
  );
  assert.equal(
    contents,
    await read(archive, "apps/control-plane-api/src/payload.txt"),
  );
  console.log(
    "Verified real managed Rush archive packaging and mesh-free npm release planning.",
  );
}

try {
  const requested = process.argv.slice(2);
  const names = requested.length === 0 ? Object.keys(groups) : requested;
  const actions = names.map((name) => {
    assert.ok(Object.hasOwn(groups, name), `Unknown matrix group: ${name}`);
    return groups[name];
  });
  const results = await Promise.allSettled(actions.map((action) => action()));
  for (const [i, result] of results.entries()) {
    if (result.status === "fulfilled") continue;
    const error = result.reason;
    console.error(`Failed matrix group: ${names[i]}`);
    if (error.stderr) {
      console.error(error.cmd);
      console.error(error.stderr.trimEnd().split("\n").slice(-25).join("\n"));
    } else {
      console.error(error.stack ?? error);
    }
    process.exitCode = 1;
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}
