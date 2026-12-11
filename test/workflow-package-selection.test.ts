import * as assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Container, Directory, Socket } from "@dagger.io/dagger";
import { resolveDetectToolchainOptions } from "../src/rush/provider-options.ts";
import { shouldPublishToolchainImage } from "../src/toolchain-images/resolve-plan.ts";

import {
  assertWorkflowScanEvidence,
  planWorkflowPackages,
  selectedWorkflowNeedsScanEvidence,
} from "../src/workflow/package-selection.ts";

// Model only the directory reads and Git/Rush queries of canonical Detect.
// Any request to build, read a provider file, install, or execute a package fails.
function fixture(affected: string[]) {
  const stages: string[] = [];
  const packageReads: string[] = [];
  const disk = (file: string) =>
    readFileSync(new URL(`./fixtures/${file}`, import.meta.url), "utf8");
  const targets = ["webapp", "server", "control-plane-api"];
  const repo = {
    file(path: string) {
      stages.push(path);
      return {
        async contents() {
          if (path === ".dagger/deploy/services-mesh.yaml") {
            return JSON.stringify({
              services: Object.fromEntries(
                targets.map((target) => [target, {}]),
              ),
            });
          }
          for (const target of targets) {
            if (path === `.dagger/deploy/targets/${target}.yaml`) {
              return `name: ${target}\ndeploy_script: deploy/${target}.sh\nruntime:\n  image: node:24\n`;
            }
            if (path === `.dagger/package/targets/${target}.yaml`) {
              packageReads.push(target);
              return target === "control-plane-api"
                ? disk("oci-contract/package-target.yaml")
                : disk(`rush-repo/${path}`);
            }
          }
          throw new Error(`Unexpected file: ${path}`);
        },
      };
    },
  } as unknown as Directory;
  const container = {
    withExec(args: string[]) {
      stages.push(args.join(" "));
      return Object.assign(Object.create(this), {
        async stdout() {
          if (args[0] === "git" && args[1] === "rev-parse") return "abc";
          assert.deepEqual(args, [
            "node",
            "common/scripts/install-run-rush.js",
            "list",
            "--json",
            "--from",
            "git:abc",
          ]);
          return JSON.stringify({
            projects: affected.map((name) => ({ name })),
          });
        },
      });
    },
  } as unknown as Container;
  return { repo, container, packageReads, stages };
}

const defaults = {
  artifactPrefix: "deploy-target",
  deployTagPrefix: "deploy/prod",
  eventName: "push",
  forceTargetsJson: "[]",
  prBaseSha: "",
};

test("the read-only probe honors a prebuilt toolchain without loading Rush cache or enabling registry writes", async () => {
  const reads: string[] = [];
  const repo = {
    file(path: string) {
      assert.equal(path, ".dagger/toolchain-images/providers.yaml");
      reads.push(path);
      return {
        contents: async () =>
          JSON.stringify({
            providers: {
              github: {
                kind: "github_container_registry",
                repository_env: "REPO",
                username_env: "USER",
                token_env: "TOKEN",
              },
            },
          }),
      };
    },
  } as unknown as Directory;
  const off = await resolveDetectToolchainOptions(repo, {});
  assert.equal(off.provider, "off");
  assert.equal(off.providers, undefined);
  assert.deepEqual(reads, []);
  for (const policy of [undefined, "lazy", "pull-or-build"]) {
    const resolved = await resolveDetectToolchainOptions(repo, {
      toolchainImageProvider: "github",
      toolchainImagePolicy: policy,
    });
    assert.equal(resolved.provider, "github");
    assert.equal(resolved.providers?.providers.github?.token_env, "TOKEN");
    assert.equal(resolved.policy, "pull-or-build");
    assert.equal(shouldPublishToolchainImage(resolved.policy), false);
  }
  await assert.rejects(
    resolveDetectToolchainOptions(repo, { toolchainImagePolicy: "unexpected" }),
    /Unsupported toolchain image policy/u,
  );
});

test("evidence only follows the selected package plans, even when other targets are OCI", async () => {
  for (const [affected, needsEvidence] of [
    [[], false],
    [["webapp", "server"], false],
    [["webapp", "control-plane-api"], true],
  ] as const) {
    const { repo, container, packageReads } = fixture([...affected]);
    const { packageTargets, ciPlan } = await planWorkflowPackages(
      repo,
      container,
      defaults,
    );
    assert.deepEqual(ciPlan.deploy_targets, affected);
    assert.deepEqual(packageReads, affected);
    assert.equal(
      selectedWorkflowNeedsScanEvidence(packageTargets, false, "private"),
      needsEvidence,
    );
    assert.equal(
      selectedWorkflowNeedsScanEvidence(packageTargets, true, "private"),
      false,
    );
    assert.equal(
      selectedWorkflowNeedsScanEvidence(packageTargets, false, "off"),
      false,
    );
  }
});

test("canonical forced, PR, and release-only selection is shared with the wrapper probe", async () => {
  const forced = fixture([]);
  const { packageTargets } = await planWorkflowPackages(
    forced.repo,
    forced.container,
    {
      ...defaults,
      eventName: "workflow_call",
      forceTargetsJson: '["control-plane-api"]',
    },
  );
  assert.equal(
    selectedWorkflowNeedsScanEvidence(packageTargets, false, "ghcr"),
    true,
  );

  const pr = fixture(["control-plane-api"]);
  const pull = await planWorkflowPackages(pr.repo, pr.container, {
    ...defaults,
    eventName: "pull_request",
    prBaseSha: "abc",
  });
  assert.deepEqual(pull.ciPlan.validate_targets, ["control-plane-api"]);
  assert.deepEqual(pr.packageReads, []);
  assert.equal(
    selectedWorkflowNeedsScanEvidence(pull.packageTargets, false, "ghcr"),
    false,
  );

  const release = await planWorkflowPackages(pr.repo, pr.container, {
    ...defaults,
    skipDeployPlanning: true,
    releaseTargets: ["npm"],
  });
  assert.deepEqual(release.ciPlan.release_targets, ["npm"]);
  assert.deepEqual(release.packageTargets, []);
});

test("actual selection guard fails closed on drift without changing direct calls", async () => {
  const { repo, container } = fixture(["control-plane-api"]);
  const { packageTargets } = await planWorkflowPackages(
    repo,
    container,
    defaults,
  );
  const guarded = {
    applicationImageProvider: "ghcr",
    dryRun: false,
    requireScanEvidence: true,
  };
  assert.throws(
    () => assertWorkflowScanEvidence(packageTargets, guarded),
    /required scan evidence socket/u,
  );
  assert.doesNotThrow(() =>
    assertWorkflowScanEvidence(packageTargets, {
      ...guarded,
      scanEvidenceSocket: {} as Socket,
    }),
  );
  assert.doesNotThrow(() =>
    assertWorkflowScanEvidence(packageTargets, { ...guarded, dryRun: true }),
  );
  assert.doesNotThrow(() =>
    assertWorkflowScanEvidence(packageTargets, {
      ...guarded,
      requireScanEvidence: false,
    }),
  );
  assert.doesNotThrow(() => assertWorkflowScanEvidence([], guarded));
});

test("a package-only Rush change is a PR validation input, not a workflow package or evidence request", async () => {
  const target = "customer-image";
  const { repo, container, packageReads, stages } = fixture([target]);
  const liveOptions = {
    dryRun: false,
    applicationImageProvider: "named",
    requireScanEvidence: true,
  };
  for (const eventName of ["pull_request", "push"]) {
    const result = await planWorkflowPackages(repo, container, {
      ...defaults,
      eventName,
      prBaseSha: eventName === "pull_request" ? "abc" : "",
    });
    assert.deepEqual(result.ciPlan.deploy_targets, []);
    assert.deepEqual(
      result.ciPlan.validate_targets,
      eventName === "pull_request" ? [target] : [],
    );
    assert.deepEqual(result.packageTargets, []);
    assert.equal(
      selectedWorkflowNeedsScanEvidence(result.packageTargets, false, "named"),
      false,
    );
    assert.doesNotThrow(() =>
      assertWorkflowScanEvidence(result.packageTargets, liveOptions),
    );
  }
  assert.deepEqual(packageReads, []);
  const stageCount = stages.length;
  await assert.rejects(
    () =>
      planWorkflowPackages(repo, container, {
        ...defaults,
        eventName: "workflow_call",
        forceTargetsJson: '["webapp","customer-image"]',
      }),
    /Unsupported forced target "customer-image"/,
  );
  assert.deepEqual(stages.slice(stageCount), [
    ".dagger/deploy/services-mesh.yaml",
    ".dagger/deploy/targets/webapp.yaml",
    ".dagger/deploy/targets/server.yaml",
    ".dagger/deploy/targets/control-plane-api.yaml",
  ]);
});

test("read-only probe accepts the workflow's wrapper arguments on both Dagger surfaces", () => {
  for (const file of ["index.ts", "local-source/local-source.ts"]) {
    const src = readFileSync(
      new URL(`../src/${file}`, import.meta.url),
      "utf8",
    );
    const signature = (method: string, resultType: string) => {
      const start = `@func({ cache: "never" })\n  async ${method}(\n`;
      assert.ok(src.includes(start));
      return src.split(start)[1].split(`  ): Promise<${resultType}> {`)[0];
    };
    assert.equal(
      signature("workflowNeedsScanEvidence", "boolean"),
      signature("workflow", "string").replace(
        "    requireScanEvidence: boolean = false,\n",
        "",
      ),
    );
  }
});
