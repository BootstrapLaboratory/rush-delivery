import { Directory, File, type Socket } from "@dagger.io/dagger";

import { activateApplicationImageProvider } from "../../application-images/activation.ts";
import { parseCiPlan } from "../../ci-plan/parse-ci-plan.ts";
import type { Gate } from "../../test-services/execute.ts";
import { buildSelectedTargets } from "../build-stage/build-deploy-targets.ts";
import { logSection } from "../../logging/sections.ts";
import { parseOptionalEnvFile } from "../../workflow/env.ts";
import { packageSelectedTargets } from "./package-deploy-targets.ts";
import { preparePackageTargets } from "./package-planning.ts";
import { validateMetadataContract } from "../../metadata/dagger-metadata-contract.ts";
import { validatedTargetInventory } from "../../metadata/metadata-contract.ts";
import { parseApplicationImageProvider } from "../../application-images/options.ts";
import { normalizeApplicationImageSourceUrl } from "../../application-images/planned-artifact.ts";
import {
  assertPackageOnlyInputs,
  assertPackageOnlySelection,
  parsePackageOnlySelection,
} from "./package-only-selection.ts";

type SelectedPackageOptions = {
  artifactPrefix: string;
  deployEnvFile?: File;
  dryRun: boolean;
  gitSha: string;
  sourceRepositoryUrl: string;
  applicationImageProvider: string;
  scanEvidenceSocket?: Socket;
};

export async function buildAndPackageOciArtifacts(
  repo: Directory,
  targetsJson: string,
  options: Omit<SelectedPackageOptions, "artifactPrefix">,
): Promise<Directory> {
  const targets = parsePackageOnlySelection(targetsJson);
  const provider = parseApplicationImageProvider(
    options.applicationImageProvider,
  );
  assertPackageOnlyInputs(
    options.gitSha,
    options.dryRun,
    provider,
    options.scanEvidenceSocket !== undefined,
  );
  normalizeApplicationImageSourceUrl(options.sourceRepositoryUrl);
  const inventory = validatedTargetInventory(
    await validateMetadataContract(repo, {
      validate_application_image_provider_metadata: provider !== "off",
      require_application_image_provider_metadata: provider !== "off",
      // This entrypoint runs plain Rush Build without a framework cache provider.
      require_rush_cache_metadata: false,
    }),
  );
  assertPackageOnlySelection(targets, inventory.packageOnly);
  logSection("Build and package explicit OCI artifacts");
  return buildAndPackageSelectedTargets(
    repo,
    targets,
    { ...options, artifactPrefix: "deploy-target" },
    inventory.packageOnly,
  );
}

export async function buildAndPackageDeployTargets(
  repo: Directory,
  ciPlanFile: File,
  artifactPrefix: string = "deploy-target",
  deployEnvFile?: File,
  dryRun: boolean = false,
  gitSha: string = "",
  sourceRepositoryUrl: string = "",
  applicationImageProvider: string = "off",
  scanEvidenceSocket?: Socket,
  testGate?: Gate,
): Promise<Directory> {
  logSection("Build and package deploy targets");

  const ciPlan = parseCiPlan(await ciPlanFile.contents());
  return buildAndPackageSelectedTargets(
    repo,
    ciPlan.deploy_targets,
    {
      artifactPrefix,
      deployEnvFile,
      dryRun,
      gitSha,
      sourceRepositoryUrl,
      applicationImageProvider,
      scanEvidenceSocket,
    },
    undefined,
    testGate,
  );
}

async function buildAndPackageSelectedTargets(
  repo: Directory,
  targets: string[],
  options: SelectedPackageOptions,
  packageOnlyTargets?: ReadonlySet<string>,
  testGate?: Gate,
): Promise<Directory> {
  const { artifactPrefix, deployEnvFile, dryRun, applicationImageProvider } =
    options;
  const hostEnv = await parseOptionalEnvFile(deployEnvFile, "deploy env");
  const packageTargets = await preparePackageTargets(
    repo,
    targets,
    artifactPrefix,
  );
  const applicationImageProviderActivation =
    await activateApplicationImageProvider(repo, packageTargets, {
      applicationImageProvider,
      dryRun,
      hostEnv,
      packageOnlyTargets,
    });

  const builtRepo = await buildSelectedTargets(
    repo,
    targets,
    deployEnvFile,
    dryRun,
    {
      hostEnv,
      packageTargets,
      testGate,
      protectedApplicationImageCredentials:
        applicationImageProviderActivation?.protectedCredentials,
    },
  );

  return packageSelectedTargets(builtRepo, packageTargets, {
    ...options,
    packageOnly: packageOnlyTargets !== undefined,
    applicationImageProviderActivation,
    frameworkMetadataRepo: repo,
    hostEnv,
  });
}
