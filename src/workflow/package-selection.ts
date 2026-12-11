import type { Container, Directory, Socket } from "@dagger.io/dagger";

import { createCiPlan, normalizeCiPlan } from "../ci-plan/parse-ci-plan.ts";
import { computeCiPlan } from "../stages/detect/compute-ci-plan.ts";
import {
  packageTargetsContainOciImage,
  preparePackageTargets,
  type PreparedPackageTarget,
} from "../stages/package-stage/package-planning.ts";

/** Both the read-only probe and the actual workflow must classify this plan. */
export async function planWorkflowPackages(
  repo: Directory,
  container: Container,
  options: {
    artifactPrefix: string;
    deployTagPrefix: string;
    eventName: string;
    forceTargetsJson: string;
    prBaseSha: string;
    releaseTargets?: string[];
    skipDeployPlanning?: boolean;
  },
) {
  const { eventName, prBaseSha } = options;
  const deployCiPlan = options.skipDeployPlanning
    ? createCiPlan({
        affectedProjectsByDeployTarget: {},
        deployTargets: [],
        mode: eventName === "pull_request" ? "pull_request" : "release",
        prBaseSha: eventName === "pull_request" ? prBaseSha : "",
        validateTargets: [],
      })
    : await computeCiPlan(
        repo,
        container,
        eventName,
        options.forceTargetsJson,
        prBaseSha,
        options.deployTagPrefix,
      );
  const ciPlan = normalizeCiPlan({
    ...deployCiPlan,
    release_targets: options.releaseTargets ?? [],
  });
  const packageTargets = await preparePackageTargets(
    repo,
    ciPlan.deploy_targets,
    options.artifactPrefix,
  );
  return { ciPlan, packageTargets };
}

export function selectedWorkflowNeedsScanEvidence(
  packageTargets: PreparedPackageTarget[],
  dryRun: boolean,
  applicationImageProvider: string,
): boolean {
  return (
    !dryRun &&
    applicationImageProvider !== "off" &&
    packageTargetsContainOciImage(packageTargets)
  );
}

/** The actual source, tags or toolchain may differ from an earlier probe. */
export function assertWorkflowScanEvidence(
  packageTargets: PreparedPackageTarget[],
  options: {
    applicationImageProvider?: string;
    dryRun?: boolean;
    requireScanEvidence?: boolean;
    scanEvidenceSocket?: Socket;
  },
): void {
  if (
    options.requireScanEvidence &&
    options.scanEvidenceSocket === undefined &&
    selectedWorkflowNeedsScanEvidence(
      packageTargets,
      options.dryRun ?? false,
      options.applicationImageProvider ?? "off",
    )
  ) {
    throw new Error(
      "Live workflow selected an OCI image without the required scan evidence socket. Rerun the wrapper to prepare private evidence recovery.",
    );
  }
}
