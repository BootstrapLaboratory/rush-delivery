---
id: "introduction"
title: "Introduction"
sidebar_label: "Introduction"
---

These docs track v0.12.0. If you're viewing a candidate preview before
publication, use v0.11.0 in the version selector for production.

Rush Delivery is a provider-adaptable Dagger module for Rush monorepos. The
framework assumes Rush is the project graph and uses `.dagger/` metadata as the
extension surface for validation, packaging, deployment, caches, and toolchains.

## Guides

- [Quick Start](../quick-start/github-actions): recommended ways to run Rush
  Delivery from GitHub Actions, CI scripts, and local working trees.
- [GitHub Action usage](../github-action): GitHub CI wrapper for validation,
  deploy release workflows, and npm package release workflows.
- [Public Dagger API](../api): callable functions and when to use them.
- [Entrypoints reference](../entrypoints): every callable Dagger function and
  separate-use workflow.
- [Workflow guide](../workflows): local and CI workflow shapes.
- [Metadata contracts](../metadata): files under `.dagger/` that define target
  behavior.
- [Provider adapters](../providers): source, registry, cache, and CI-provider
  boundaries.
- [Bounded local-copy imports](../local-copy-source-imports): exclude disposable
  worktree data before Dagger uploads it, with tested inclusion and recovery.
- [Project-owned Rush toolchain](../rush-toolchain): safely add digest-pinned,
  checksummed executables to every Rush lifecycle.
- [Upgrade to v0.12.0](../upgrade-v0-12-0): upgrade from v0.11.0 and optionally run Rush under explicit non-root IDs.
- [Upgrade to v0.11.0](../upgrade-v0-11-0): upgrade from v0.10.0 or v0.10.2 and opt in to customer-distributed images.
- [Upgrade to v0.10.2](../upgrade-v0-10-2): target-based OCI recovery and isolated Action inputs.
- [Package-only OCI images in a mixed repo](../tutorial/oci-application-images/package-only-images):
  ship a signed image without making it a managed service.
- [Upgrade to v0.10.1](../upgrade-v0-10-1): portable private recovery and large-report integrity.
- [Upgrade to v0.10.0](../upgrade-v0-10-0): Dagger alignment and unrated findings.
- [Upgrade to v0.9.1](../upgrade-v0-9-1): required patch for bounded local-copy
  runs through the GitHub Action.
- [Upgrade to v0.9.0](../upgrade-v0-9-0): compatibility, canary, and recovery
  guidance for v0.8.1 users.
- [OCI application images tutorial](../tutorial/oci-application-images):
  runnable path from provider-off planning through signed publication,
  digest-only deploy, split-stage handoff, and rollback.
- [OCI application images](../oci-application-images): build-once image
  publication, verified evidence, and digest-only deploy handoff.
- [OCI registry recipes](../oci-registry-recipes): provider metadata,
  permissions, retention, and cleanup for common registries.
- [OCI application image troubleshooting](../oci-application-image-troubleshooting):
  diagnosis and recovery by release phase.
- [Environment-selected OCI profiles](../tutorial/oci-application-images/environment-profiles):
  route one provider definition to staging and production repositories.
- [Mixed Node/Python toolchain](../tutorial/mixed-node-python-toolchain):
  run a Python ownership test from Rush before packaging a customer image.
- [Development](../development): maintainer checks, website build notes, and
  generated documentation inputs.
- [AI architecture](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/.ai/architecture.md): high-level design map for future
  coding agents.
- [AI conventions](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/.ai/conventions.md): contribution rules and invariants.

## Source Of Truth

The schemas under [`../schemas`](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/schemas) are the field-level metadata
contract. These docs explain intent and usage; schemas define file shape.

Published schemas are available from the documentation site:

- `https://bootstraplaboratory.github.io/rush-delivery/schemas/<schema>.schema.json`
- `https://bootstraplaboratory.github.io/rush-delivery/schemas/v0.12.0/<schema>.schema.json`

Use exact versioned schema URLs in project metadata editor hints so older
projects keep the schema contract they were written against. The root
`/schemas/` URLs point at the current release line.

## Package Release Reference

The package release docs use
[BootstrapLaboratory/labkit](https://github.com/BootstrapLaboratory/labkit) as a
real npm package publishing reference. LabKit publishes public npm packages with
Rush Delivery `v0.7.0`, Rush change files, `.dagger/release/npm.yaml`, and the
same package release contract that can run standalone or as part of
`workflow`.
