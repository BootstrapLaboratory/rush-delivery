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

const WORKDIR = "/workspace";

export type BuildDeployTargetsOptions = {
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

  const prepared = await prepareRushContainer(repo);
  await assertRushHomeProjection(repo, prepared, buildEnv);
  let container = withBuildEnvironment(
    installRush(prepared).withEnvVariable("FAILURE_MODE", "deploy"),
    buildEnv,
  );

  for (const { command, args } of buildRushLifecycleSteps(targets)) {
    console.error(`[build] Rush command: ${args[1]}`);
    container = container.withExec([command, ...args], {
      expand: false,
    });
  }

  return container.directory(WORKDIR);
}
