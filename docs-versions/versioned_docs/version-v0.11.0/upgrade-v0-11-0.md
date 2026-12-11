---
id: "upgrade-v0-11-0"
title: "Upgrade To v0.11.0"
sidebar_label: "Upgrade To v0.11.0"
description: "Upgrade safely and opt in to package-only OCI."
---

These are migration instructions for v0.11.0. Before the tag and release
asset exist, test an approved candidate SHA with its checkout's launcher;
do not install it in production. Keep Dagger CLI **and engine** on v0.21.12.

## Upgrade existing workflows first

1. Advance the GitHub Action and remote module to v0.11.0 in the same change.
   Install the [checksummed launcher](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.11.0/docs/local-copy-source-imports.md#install-the-versioned-launcher)
   and update editor hints to the [exact v0.11.0 schemas](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.11.0/schemas/v0.11.0).
   For example, use the package target editor URL
   `https://bootstraplaboratory.github.io/rush-delivery/schemas/v0.11.0/package-target.schema.json`.
   No managed Package, Deploy, mesh, CI-plan, npm release, or Grype-policy
   migration is required. The v2 handoff is unchanged.
2. From **v0.10.0**, account for both intervening changes: [v0.10.1 private
   recovery and large-report verification](../upgrade-v0-10-1) and
   [v0.10.2 target-based recovery and private runner paths](../upgrade-v0-10-2).
   For Action jobs keep caller-owned env files, mapped files and runtime inputs
   outside imported source. Clean the Action's `input-dir` after the last trusted
   consumer; it is separate from retained reports. Keep a pre-existing, private
   evidence root outside the source/build/runtime mounts. On rejection use
   the trusted step's `scan-evidence-dir` output before the runner exits.
   From **v0.10.2**, these boundaries and inputs are unchanged.
3. If your verification policy pins provenance identities, allow builder
   `https://github.com/BootstrapLaboratory/rush-delivery@v0.11.0` and build type
   `https://bootstraplaboratory.github.io/rush-delivery/build-types/oci-image/v0.11.0`
   for new publications. Retain the old exact identities and verification keys
   for images already signed. Do not replace exact policies with a wildcard.
4. Run the existing managed workflow with `dry-run: true` and verify the
   expected targets and artifact kinds before enabling any new target.
   `call ping` only checks that the module starts and is callable.

## Opt in after upgrading

In the existing mixed repo, add or correct the customer project's OCI
Package YAML with `delivery: package_only`. Leave it out of the mesh, mesh
dependencies and Deploy metadata. Keep it out of managed forced targets and
CI plans. Run the credential-free planned example in the
[mixed-repository tutorial](../tutorial/oci-application-images/package-only-images)
before running a protected one-image canary. Continue to run the existing
managed pipeline separately.

For private recovery, run the **first** package-only live call inside
`rush-delivery-local --with-scan-evidence`. On rejection, read the private
path announced by the wrapper and use the exact retained Grype bytes if it
reports `retained`. Other receipt statuses are not successful scans. Do not
repeat Package just to retrieve evidence. Follow the
[runbook](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.11.0/docs/oci-application-image-troubleshooting.md#retry-decision) if a registry
mutation may have started.

## Roll back safely

Revert the new invocation, Package metadata and pins together (Action,
module, launcher and editor schemas). If the older version must process
this checkout, remove the **entire** package-only Package file from its
view first. Removing only `delivery: package_only` recreates an orphan
and will break a managed-only operation. The Rush project can remain.
Preserve already published digests, signatures, attestations and historic
verification allowlists. Roll back customer distribution by selecting a
previously verified digest; do not try to Deploy the package-only bundle.
