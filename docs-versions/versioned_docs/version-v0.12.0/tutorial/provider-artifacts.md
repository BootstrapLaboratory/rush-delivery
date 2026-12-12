---
title: "Provider Artifacts"
sidebar_label: "Provider Artifacts"
---

Provider artifacts are the reusable pieces that make Rush Delivery fast in CI:

- toolchain images
- Rush install cache

Application images use a third, deliberately separate provider contract. They
are product deploy artifacts rather than reusable framework acceleration
artifacts, so they do not share these image names, policies, or retention.

The example stores both in GitHub Container Registry through metadata in:

- [`.dagger/toolchain-images/providers.yaml`](https://github.com/BootstrapLaboratory/typescript_monorepo_nestjs_relay_trunk/blob/main/.dagger/toolchain-images/providers.yaml)
- [`.dagger/rush-cache/providers.yaml`](https://github.com/BootstrapLaboratory/typescript_monorepo_nestjs_relay_trunk/blob/main/.dagger/rush-cache/providers.yaml)

## Toolchain Images

Toolchain images are built from runtime metadata. For example, the Rush workflow
toolchain contains Node and Git, while deploy target toolchains can include
cloud CLIs, Docker CLI, or other deploy tools.

The metadata points Rush Delivery at GHCR:

```yaml
providers:
  github:
    kind: github_container_registry
    registry: ghcr.io
    image_namespace: rush-delivery-toolchains
    repository_env: GITHUB_REPOSITORY
    token_env: GITHUB_TOKEN
    username_env: GITHUB_ACTOR
```

The Rush bootstrap image contains the tools used to run Rush. Its tag is a
hash of the bootstrap inputs, including the base image, install commands
and configured downloads. Changing only `run_as` keeps the same bootstrap
tag: Rush Delivery prepares the execution account and checkout **after** it
resolves the image.

## Rush Install Cache

The Rush install cache stores selected dependency directories in a separate
OCI image. In `.dagger/rush-cache/providers.yaml`, `cache.version` selects
the **tag** of that image:

```yaml
cache:
  version: v1
  paths:
    - common/temp/install-run
    - common/temp/node_modules
    - common/temp/pnpm-store
```

With the example above, a repo with no Rush toolchain file or a v1 toolchain
uses `rush-install:v1`. Opting in to UID 1001 and GID 1002 with a v2
toolchain selects `rush-install-nonroot-v1-1001-1002:v1` in the same registry
namespace. Changing either ID changes the **image name**, not the tag. Grant
access to that image and expect a cold install if the pair has no snapshot.
Switching back can reuse the previous pair's snapshot; do not copy it between
identities.

On a hit, Rush Delivery restores the selected paths before `rush install`
and lets Rush reconcile dependencies. Keep `cache.version` when only the
IDs change. Choose a new tag when changing the set of cache paths or when
you want a fresh snapshot for the same identity. See the
[provider reference](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/docs/providers.md#rush-cache-providers) for permissions
and the [upgrade guide](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/docs/upgrade-v0.12.0.md#upgrade-existing-workflows-first)
if a declared cache path goes through a symbolic link.

## Policies

Use different policies for pull requests and trusted release workflows.

For pull requests:

```yaml
permissions:
  contents: read
  packages: read

with:
  entrypoint: validate
  toolchain-image-provider: github
  toolchain-image-policy: pull-or-build
  rush-cache-provider: github
  rush-cache-policy: pull-or-build
```

`pull-or-build` pulls existing artifacts. On miss, it builds or installs
locally and does not publish. This keeps PRs read-only.

For trusted release workflows:

```yaml
permissions:
  contents: write
  packages: write

with:
  toolchain-image-provider: github
  rush-cache-provider: github
```

`lazy` is the trusted workflow policy. Toolchain images are published when they
are missing. Rush cache is restored when available, then the post-install cache
is published after a successful install.

## Application Image Provider

If a later package target uses `artifact.kind: oci_image`, add
`.dagger/application-images/providers.yaml`. This is illustrative provider
metadata; replace the example registry and namespace with an accepted registry
recipe:

```yaml
providers:
  release:
    kind: oci_registry
    registry: registry.example.com
    repository_prefix: product/images
    username_env: OCI_USERNAME
    token_env: OCI_TOKEN
    signing_key_env: OCI_SIGNING_KEY
    signing_password_env: OCI_SIGNING_PASSWORD
    verification_key_env: OCI_SIGNING_PUBLIC_KEY
```

Select it only for a trusted live workflow. Provider `off` is sufficient for
filesystem-only projects and OCI dry runs. Registry/signing credentials are
Package-only Dagger secrets; deployment receives the verified digest instead.
Do not put these values in `runtime-file-map` or expose their names from package
build or deploy target metadata.

Continue OCI setup in the dedicated
[OCI application images tutorial](../oci-application-images). Before a
live release, review the [production guide](../../oci-application-images),
[registry recipes](../../oci-registry-recipes), and
[troubleshooting guide](../../oci-application-image-troubleshooting).

## Checklist

- Configure provider metadata in `.dagger`.
- Pass `GITHUB_ACTOR`, `GITHUB_REPOSITORY`, and `GITHUB_TOKEN` through CI env.
- Use `packages: read` for PR validation.
- Use `packages: write` only in trusted workflows.
- Bump `cache.version` only when you intentionally want a fresh Rush install
  cache snapshot.

Next: [Package Targets](../package-targets).
