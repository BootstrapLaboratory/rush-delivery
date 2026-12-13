import { Directory, File, type Socket } from "@dagger.io/dagger";

import {
  activateApplicationImageProvider,
  type ApplicationImageProviderActivation,
} from "../../application-images/activation.ts";
import { parseCiPlan } from "../../ci-plan/parse-ci-plan.ts";
import { logSection } from "../../logging/sections.ts";
import { canonicalizeFrameworkRuntime } from "../../runtime/framework-runtime.ts";
import {
  installRush,
  prepareRushContainer,
  prepareRushWorkspaceContainer,
} from "../../rush/container.ts";
import { parseOptionalEnvFile } from "../../workflow/env.ts";
import { executePackagePlans } from "./execute-package-plans.ts";
import { packagePlansRequireRushInstall } from "./package-install.ts";
import {
  preparePackageTargets,
  type PreparedPackageTarget,
} from "./package-planning.ts";
import { writePackageRuntimeMetadata } from "./package-runtime-metadata.ts";

export type PackageDeployTargetsOptions = {
  scanEvidenceSocket?: Socket;
  applicationImageProviderActivation?: ApplicationImageProviderActivation;
  frameworkMetadataRepo?: Directory;
  hostEnv?: Record<string, string>;
  packageTargets?: PreparedPackageTarget[];
};

export async function packageDeployTargets(
  repo: Directory,
  ciPlanFile: File,
  artifactPrefix: string = "deploy-target",
  gitSha: string = "",
  sourceRepositoryUrl: string = "",
  dryRun: boolean = true,
  deployEnvFile?: File,
  applicationImageProvider: string = "off",
  options: PackageDeployTargetsOptions = {},
): Promise<Directory> {
  const ciPlan = parseCiPlan(await ciPlanFile.contents());
  const packagePlans =
    ciPlan.deploy_targets.length === 0
      ? []
      : (options.packageTargets ??
        (await preparePackageTargets(
          repo,
          ciPlan.deploy_targets,
          artifactPrefix,
        )));
  return packageSelectedTargets(repo, packagePlans, {
    ...options,
    gitSha,
    sourceRepositoryUrl,
    dryRun,
    deployEnvFile,
    applicationImageProvider,
  });
}

export async function packageSelectedTargets(
  repo: Directory,
  packagePlans: PreparedPackageTarget[],
  options: Omit<PackageDeployTargetsOptions, "packageTargets"> & {
    gitSha: string;
    sourceRepositoryUrl: string;
    dryRun: boolean;
    deployEnvFile?: File;
    applicationImageProvider: string;
    packageOnly?: boolean;
  },
): Promise<Directory> {
  const {
    gitSha,
    sourceRepositoryUrl,
    dryRun,
    deployEnvFile,
    applicationImageProvider,
  } = options;
  logSection("Package deploy artifacts");

  if (packagePlans.length === 0) {
    console.error("[package] no deploy targets selected");
    return writePackageRuntimeMetadata(
      await canonicalizeFrameworkRuntime(
        options.frameworkMetadataRepo ?? repo,
        repo,
      ),
      [],
      new Map(),
      undefined,
    );
  }

  const hostEnv =
    options.hostEnv ??
    (await parseOptionalEnvFile(deployEnvFile, "deploy env"));
  const applicationImageProviderActivation =
    options.applicationImageProviderActivation ??
    (await activateApplicationImageProvider(
      options.frameworkMetadataRepo ?? repo,
      packagePlans,
      {
        applicationImageProvider,
        dryRun,
        hostEnv,
      },
    ));
  const needsRushInstall = packagePlansRequireRushInstall(packagePlans);
  const container = needsRushInstall
    ? installRush(
        await prepareRushContainer(
          repo,
          {},
          options.frameworkMetadataRepo ?? repo,
        ),
      )
    : prepareRushWorkspaceContainer(repo);
  const result = await executePackagePlans(
    options.frameworkMetadataRepo ?? repo,
    container,
    packagePlans,
    {
      applicationImageProviderActivation,
      packageOnly: options.packageOnly,
      scanEvidenceSocket: options.scanEvidenceSocket,
      applicationImageProvider,
      dryRun,
      gitSha,
      hostEnv,
      sourceRepositoryUrl,
    },
  );

  return result.repo;
}
