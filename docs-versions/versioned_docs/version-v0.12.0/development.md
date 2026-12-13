---
id: "development"
title: "Development"
sidebar_label: "Development"
description: "Maintain this repository and generated documentation."
---

This page is for maintaining the Rush Delivery repository itself. User-facing
setup lives in the [Quick Start](../quick-start/github-actions).

## Local Checks

Run the Dagger self-check before changing metadata, schemas, or module source:

```sh
dagger call self-check
```

Run the TypeScript and test suite from the repository root:

```sh
npm run typecheck
npm test
```

For changes to Rush execution identity, use the same provider-off consumer
smoke as PR CI. It uses Dagger CLI and engine `v0.21.12`, Node 24, and a
disposable mixed repository. Python runs inside the Rush toolchain; you do not
need host Python, a test account, or registry credentials.

```sh
bash test/scripts/run-rush-toolchain-engine.sh --consumer smoke
```

Use `--consumer local` for the extra identity and legacy controls. Use
`--consumer git` for validation of an exact commit through a disposable Git
server. The Git control uses the generated Dagger SDK in `sdk/` and the
installed project dependencies; the PR smoke needs neither on the host. These
checks do not qualify publication, registry access or live deployment.

OCI application-image changes also need the live disposable-registry
acceptance path. It creates temporary Cosign keys, publishes a short-lived
scratch image, and verifies the digest manifest and evidence:

```sh
test/scripts/run-oci-acceptance.sh
```

The acceptance script requires Dagger but no host Docker or Podman CLI, socket,
or daemon. It creates temporary Cosign material and performs framework image
build/publication through Dagger.
The Package implementation pins Syft 1.50.0, Grype 0.116.1, and Cosign 3.1.2 by
immutable image digest. Update each version and digest together, then rerun the
unit, Dagger self-check, and live acceptance paths. Cosign `3.1.2` also pins the
deprecated `--new-bundle-format=false` registry-storage contract. A Cosign bump
must first prove the replacement CLI flags, signature/attestation storage,
independent three-way verification, full tagged/untagged cleanup, and exact live
registry acceptance; never update only the version/digest and assume compatible
artifact semantics.

The pinned Dagger `v0.21.12` engine requires `Container.withExec` stdout
redirection to resolve to a writable regular file in the container filesystem.
It rejects `redirectStdout: "/dev/null"` before starting the command with
`Error: open redirect stdout file: cannot resolve path "/dev/null"`. Keep the
six registry Cosign commands on their distinct
`/tmp/rush-delivery-cosign-*.stdout` sinks. Those files exist only in the
ephemeral Cosign container and are neither exported nor retained as release
evidence. Engine or Cosign upgrades must retain the engine regression proving a
real regular-file redirect works; a failure at a named Cosign stage does not by
itself prove that the Cosign process started.

Every public Dagger function must declare an intentional cache scope. Calls that
observe mutable external state, execute project code, or create side effects use
`cache: "never"`; inspection-only functions may use session caching. Because
that setting does not disable container layer caching, Cosign preflight and
publication, Grype scans, Deploy scripts, and npm release also receive a fresh
non-secret execution input. Keep those checks aligned with Dagger's official
[function-caching](https://docs.dagger.io/extending/function-caching/) and
[secret-handling](https://docs.dagger.io/extending/secrets/) guidance. Never
write raw or derived credentials into a container filesystem layer.

## Website Checks

The public GitHub Pages site currently builds from
[`../website-docusaurus`](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/website-docusaurus). It uses Docusaurus, generates
docs pages from `website-docusaurus/docs-tree.yaml`, and is deployed by
[`../.github/workflows/pages.yml`](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/.github/workflows/pages.yml).

The two sites have independent lockfiles and are not root Yarn workspaces. From
a clean checkout, install each site exactly before running its checks:

```sh
npm ci --prefix website
npm ci --prefix website-docusaurus
```

```sh
npm run site:docusaurus:check
npm run site:docusaurus:build
```

The Astro + Starlight comparison site remains under [`../website`](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/website).

```sh
npm run site:check
npm run site:build
```

## Generated Site Inputs

The root [`docs`](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/docs) directory is the source of truth for generated website
docs. When adding or renaming public docs pages, update both:

- [`../website-docusaurus/docs-tree.yaml`](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/website-docusaurus/docs-tree.yaml)
- [`../website/docs-tree.yaml`](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/website/docs-tree.yaml)

Schemas under [`../schemas`](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/schemas) are copied into the static site during
website builds and are published under `/rush-delivery/schemas/`. Exact release
schemas also live under versioned subdirectories such as
`/rush-delivery/schemas/v0.12.0/`.

When releasing a version that changes schema behavior, create a new versioned
schema snapshot such as `schemas/v0.12.0`, keep earlier directories immutable,
and update the root schemas to the current release shape.

## Versioned Docusaurus Docs

Docusaurus is the canonical versioned documentation site. The current editable
docs stay in [`docs`](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/docs), while released snapshots are committed under
[`../docs-versions`](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/docs-versions).

Docusaurus expects `versions.json`, `versioned_docs`, and `versioned_sidebars`
inside the website directory, so
[`../website-docusaurus/scripts/sync-versioned-inputs.mjs`](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/website-docusaurus/scripts/sync-versioned-inputs.mjs)
copies the canonical root snapshots into Docusaurus-local generated inputs
before `start`, `build`, and `check`.

After a docs-bearing release:

1. Update the current docs version in
   [`../website-docusaurus/docusaurus.config.ts`](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/website-docusaurus/docusaurus.config.ts).
2. Add the previous current version to `publishedVersions` in
   [`../website-docusaurus/scripts/sync-versioned-docs.mjs`](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/website-docusaurus/scripts/sync-versioned-docs.mjs)
   when the release changed public docs.
3. Run:

   ```sh
   npm --prefix website-docusaurus run sync-versioned-docs
   npm --prefix website-docusaurus run sync-versioned-inputs
   npm run site:docusaurus:check
   ```

4. Confirm the generated versioned docs and sidebars match the released tag.

When preparing documentation for the next release line, snapshot the latest
released documentation before editing root [`docs`](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/docs). In practice, finish and
tag the release, run the versioned docs sync so `docs-versions` contains a
directory for that released tag, and only then update current docs for the next
version. This keeps published docs stable for users pinned to older module
versions.

Patch releases do not need a new docs snapshot when user-facing docs did not
change. Versioned docs should point users at exact versioned schema URLs where
editor stability matters, while root schema URLs continue to track the current
release.

## Qualifying OCI readback and startup

Before spending hosted runner time, run `npm run test:oci-preparation` from
the release checkout. This builds the canonical fixture with real Syft and
Grype, applies the Package policy, and stops before registry publication.
No registry credentials or signing keys are needed. A cold engine needs
network access for build inputs and the scanner database. A missing database
or interrupted engine is not a successful scan.

Single-image hosted acceptance writes fixed reason codes in the v3 diagnostic
artifact's `preparation_detail` field. For example, `image-build` indicates a
Docker build failure, `grype-execution` a scanner execution failure, and
`grype-policy` a policy rejection. These codes do not disclose the raw report
or determine whether registry cleanup is needed: use `mutation_state` and
`cleanup_state` for that. See the [maintainer command](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/test/scripts/run-oci-preparation.sh).

On a fresh hosted runner, OCI acceptance requires the pinned CLI/engine
handshake and exact `call ping` response before the one-image fixture. An
SDK initialization failure precedes application code. The fixture verifies
the signature and both attestations independently, fetches the published
manifest and blobs by digest using pinned Skopeo, and checks their sizes and
hashes before Deploy. Rebuilding an archive from an imported container is not
a registry readback: identical layers can accompany different config/history
and therefore a different signed subject. Mutation commands are never retried.

Dispatch release smoke from the ref being qualified, not from a newer
workflow against an older tag. The v0.12.0 smoke checks both package-only
behavior and the non-root consumer against the exact remote module. Dispatch
the workflow on the candidate ref with `target_ref` and `expected_commit`
set to its full commit SHA and `verify_release_asset=false`. After tagging
and publishing, dispatch from the tag with the exact tag, peeled SHA,
and `verify_release_asset=true`. Keep historical releases on their own
workflow definitions.
