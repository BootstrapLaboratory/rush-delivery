import * as assert from "node:assert/strict";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { readFile } from "node:fs/promises";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const workflowPath = path.join(testDirectory, "../.github/workflows/ci.yml");

type Job = {
  "runs-on": string;
  "timeout-minutes": number;
  permissions?: Record<string, string>;
  steps: Array<{
    name?: string;
    run?: string;
    shell?: string;
    uses?: string;
    with?: Record<string, unknown>;
  }>;
};

test("direct CI runs the unconfigured non-root project test path", async () => {
  const source = await readFile(workflowPath, "utf8");
  const workflow = parseYaml(source) as {
    concurrency: { "cancel-in-progress": boolean; group: string };
    jobs: Record<string, Job>;
    on: { pull_request: unknown; push: { branches: string[] } };
    permissions: Record<string, string>;
  };

  assert.ok(Object.hasOwn(workflow.on, "pull_request"));
  assert.deepEqual(workflow.on.push.branches, ["main"]);
  assert.deepEqual(workflow.permissions, { contents: "read" });
  assert.deepEqual(workflow.concurrency, {
    "cancel-in-progress": true,
    group: "ci-${{ github.workflow }}-${{ github.ref }}",
  });
  assert.equal(workflow.jobs.test["runs-on"], "ubuntu-latest");
  assert.equal(workflow.jobs.test["timeout-minutes"], 30);

  const steps = workflow.jobs.test.steps;
  assert.ok(
    steps.some(
      (step) =>
        step.uses ===
        "actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803",
    ),
  );
  assert.ok(
    steps.some(
      (step) =>
        step.uses ===
          "actions/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38" &&
        step.with?.["node-version"] === "24.15.0" &&
        step.with.cache === "yarn" &&
        step.with["cache-dependency-path"] === "yarn.lock",
    ),
  );

  const commands = steps.flatMap((step) => (step.run ? [step.run] : []));
  assert.ok(commands.includes("yarn install --frozen-lockfile"));
  assert.ok(commands.includes("git diff --exit-code"));
  assert.ok(
    commands.some(
      (command) =>
        command.includes("[[ $(id -u) == 0 ]]") &&
        command.includes("env -u OCI_V081_MATRIX_TEMP_ROOT npm test"),
    ),
  );

  assert.doesNotMatch(source, /OCI_V081_MATRIX_TEMP_ROOT:\s*\S+/u);
  assert.doesNotMatch(source, /packages:\s+write/u);
  assert.doesNotMatch(source, /secrets\./u);

  for (const job of Object.values(workflow.jobs)) {
    for (const step of job.steps) {
      if (step.uses) assert.match(step.uses, /@[a-f0-9]{40}$/u);
    }
  }
});

test("PRs run the bounded local Rush consumer check on the pinned Dagger pair", async () => {
  const workflow = parseYaml(await readFile(workflowPath, "utf8")) as {
    jobs: Record<string, Job>;
  };
  const pin = (
    await readFile(
      path.join(testDirectory, "../.devcontainer/Dockerfile"),
      "utf8",
    )
  ).match(/^ARG DAGGER_VERSION=(\S+)$/mu);
  assert.ok(pin);
  const engineVersion = "v" + pin[1];
  const job = workflow.jobs["rush-consumer"];
  assert.equal(job["runs-on"], "ubuntu-latest");
  assert.equal(job["timeout-minutes"], 20);
  assert.ok(
    job.steps.some(
      (s) =>
        s.run?.includes("regenerate-module.sh --check") &&
        s.run.includes("run-module-boundary.sh"),
    ),
  );
  assert.equal(job.permissions, undefined);
  assert.ok(
    job.steps.some(
      (step) =>
        step.uses?.startsWith("actions/checkout@") &&
        step.with?.["persist-credentials"] === false,
    ),
  );
  assert.ok(
    job.steps.some(
      (step) =>
        step.uses?.startsWith("dagger/dagger-for-github@") &&
        step.with?.version === engineVersion,
    ),
  );
  const command =
    "bash test/scripts/run-rush-toolchain-engine.sh --consumer smoke";
  const step = job.steps.find((step) => step.run?.includes(command));
  assert.ok(step?.run);
  assert.equal(step.shell, "bash");

  // Exercise the actual workflow body, with no engine and no host privileges.
  // The host UID need not equal either of the project's configured IDs.
  for (const [idResult, expectedStatus, startsSmoke] of [
    ["printf '0\\n'", 1, false],
    ["return 9", 9, false],
    ["printf '2307\\n'", 17, true],
  ] as const) {
    const result: SpawnSyncReturns<string> = spawnSync(
      "bash",
      [
        "-c",
        [
          `id() { [[ "$*" == "-u" ]] || return 33; ${idResult}; }`,
          'bash() { printf "started: %s\\n" "$*"; return 17; }',
          step.run,
        ].join("\n"),
      ],
      { encoding: "utf8" },
    );
    assert.equal(result.status, expectedStatus, result.stderr);
    if (startsSmoke) {
      assert.match(result.stdout, /Dagger CLI host UID: 2307/u);
      assert.match(
        result.stdout,
        /^started: test\/scripts\/run-rush-toolchain-engine\.sh --consumer smoke$/mu,
      );
    } else {
      assert.doesNotMatch(result.stdout, /started:/u);
      if (expectedStatus === 1) assert.match(result.stderr, /non-root/u);
    }
  }
});
