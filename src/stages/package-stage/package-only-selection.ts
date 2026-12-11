import { isSelectablePackageOnlyTarget } from "../../application-images/evidence-target.ts";

export function parsePackageOnlySelection(targetsJson: string): string[] {
  let value: unknown;
  try {
    value = JSON.parse(targetsJson);
  } catch {
    throw new Error("targetsJson must be valid JSON.");
  }
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("targetsJson must be a nonempty array of target names.");
  }
  const targets = new Set<string>();
  for (const target of value) {
    if (typeof target !== "string" || !isSelectablePackageOnlyTarget(target)) {
      throw new Error("targetsJson contains an unsafe or invalid target name.");
    }
    if (targets.has(target)) {
      throw new Error("targetsJson contains duplicate target names.");
    }
    targets.add(target);
  }
  return [...targets];
}

export function assertPackageOnlySelection(
  targets: string[],
  eligible: ReadonlySet<string>,
): void {
  for (const target of targets) {
    if (!eligible.has(target)) {
      throw new Error(
        `Target ${JSON.stringify(target)} is not a declared package-only OCI target.`,
      );
    }
  }
}

export function assertPackageOnlyInputs(
  gitSha: string,
  dryRun: boolean,
  provider: string,
  hasEvidenceSocket: boolean,
): void {
  if (gitSha.length !== 40 || /[^a-f0-9]/.test(gitSha)) {
    throw new Error(
      "Package-only OCI packaging requires a full lowercase Git commit SHA.",
    );
  }
  if (!dryRun && provider === "off") {
    throw new Error(
      "Live OCI image packaging requires applicationImageProvider to select a configured provider.",
    );
  }
  if (!dryRun && !hasEvidenceSocket) {
    throw new Error(
      "Live package-only OCI packaging requires a private scan evidence socket before Build.",
    );
  }
}
