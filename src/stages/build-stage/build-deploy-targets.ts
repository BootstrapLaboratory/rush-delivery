import { Directory, File } from "@dagger.io/dagger";

import type { ProtectedApplicationImageCredential } from "../../application-images/environment-boundary.ts";
import { parseCiPlan } from "../../ci-plan/parse-ci-plan.ts";
import { logSection } from "../../logging/sections.ts";
import { installRush, prepareRushContainer } from "../../rush/container.ts";
import { assertRushHomeProjection } from "../../rush-toolchain/home.ts";
import { parseDeployEnvFile } from "../deploy/runtime-env.ts";
import type { PreparedPackageTarget } from "../package-stage/package-planning.ts";
import {
  resolvePackageBuildEnvironment,
  resolvePackageBuildEnvironmentFromDefinitions,
  withBuildEnvironment,
} from "./build-env.ts";
import { buildRushLifecycleSteps } from "../../rush/rush-command-plan.ts";
import { executeGate, type Gate } from "../../test-services/execute.ts";

const WORKDIR = "/workspace";

export type BuildDeployTargetsOptions = {
  testGate?: Gate;
  hostEnv?: Record<string, string>;
  packageTargets?: PreparedPackageTarget[];
  protectedApplicationImageCredentials?: ProtectedApplicationImageCredential[];
};

export async function buildDeployTargets(
  repo: Directory,
  ciPlanFile: File,
  deployEnvFile?: File,
  dryRun: boolean = false,
  options: BuildDeployTargetsOptions = {},
): Promise<Directory> {
  const ciPlan = parseCiPlan(await ciPlanFile.contents());
  return buildSelectedTargets(
    repo,
    ciPlan.deploy_targets,
    deployEnvFile,
    dryRun,
    options,
  );
}

export async function buildSelectedTargets(
  repo: Directory,
  targets: string[],
  deployEnvFile: File | undefined,
  dryRun: boolean,
  options: BuildDeployTargetsOptions,
): Promise<Directory> {
  const hostEnv =
    options.hostEnv ??
    (deployEnvFile ? parseDeployEnvFile(await deployEnvFile.contents()) : {});

  logSection("Rush build");

  if (targets.length === 0) {
    console.error("[build] no deploy targets selected");
    return repo;
  }

  console.error(`[build] Rush targets: ${targets.join(", ")}`);

  const buildEnvironmentOptions = {
    dryRun,
    protectedApplicationImageCredentials:
      options.protectedApplicationImageCredentials,
    requirePackageTargets: true,
    stage: "build",
  };
  const buildEnv = options.packageTargets
    ? resolvePackageBuildEnvironmentFromDefinitions(
        options.packageTargets,
        hostEnv,
        buildEnvironmentOptions,
      )
    : await resolvePackageBuildEnvironment(
        repo,
        targets,
        hostEnv,
        buildEnvironmentOptions,
      );
  if (Object.keys(buildEnv).length > 0) {
    console.error(
      `[build] Environment: ${Object.keys(buildEnv).sort().join(", ")}`,
    );
  }

  const gate = options.testGate;
  if (gate) {
    const unavailable = new Set(
      options.protectedApplicationImageCredentials?.map((c) => c.name),
    );
    for (const {
      definition: { build },
    } of options.packageTargets ?? []) {
      for (const name of [
        ...build.pass_env,
        ...Object.keys(build.map_env),
        ...Object.values(build.map_env),
        ...Object.keys(build.dry_run_defaults),
      ])
        unavailable.add(name);
    }
    if (
      Object.keys(gate.profile.test_urls ?? {}).some((name) =>
        unavailable.has(name),
      )
    )
      throw new Error(
        "Managed test URL conflicts with a selected environment projection.",
      );
  }
  const prepared = await prepareRushContainer(repo);
  await assertRushHomeProjection(repo, prepared, buildEnv);
  const installed = installRush(prepared).withEnvVariable(
    "FAILURE_MODE",
    "deploy",
  );
  let container = withBuildEnvironment(installed, buildEnv);

  for (const { command, args } of buildRushLifecycleSteps(targets)) {
    console.error(`[build] Rush command: ${args[1]}`);
    if (gate && args[1] === "test") {
      const pre = await container.sync();
      // Reconstruct from the installed toolchain environment, never a flattened
      // caller environment; only the evaluated post-lint filesystem crosses.
      await executeGate(
        repo,
        installed.withRootfs(pre.rootfs()),
        { command, args },
        gate,
      );
      continue;
    }
    container = container.withExec([command, ...args], {
      expand: false,
    });
  }

  return container.directory(WORKDIR);
}
