---
id: "rush-toolchain"
title: "Project-Owned Rush Toolchain"
sidebar_label: "Project-Owned Rush Toolchain"
description: "Add digest-pinned, checksummed tools to the shared Rush image."
---

Use `.dagger/toolchains/rush.yaml` to install deterministic tools and, if
needed, run repository-owned Rush commands as an explicit unprivileged user.
This is a repository-wide Rush setting, not a way to choose the user in an
application image or on the CI runner.

Projects without this file keep the exact existing Node-only toolchain spec,
hash, provider cache reference, and provider-off behavior.

## Contract

Use the exact versioned
[`rush-toolchain` schema](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/schemas/v0.12.0/rush-toolchain.schema.json). The same
metadata is available as a tested
[configuration fragment](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/examples/deployment-environment-compatibility/rush-toolchain.yaml):

```yaml
# yaml-language-server: $schema=https://bootstraplaboratory.github.io/rush-delivery/schemas/v0.12.0/rush-toolchain.schema.json
version: rush-delivery-rush-toolchain/v1
base_image: node:24-bookworm-slim@sha256:65932751ed4073ed02f5c04e494e4b2572a891b7dbea0568a863dc80341bf848
platform: linux/amd64
downloads:
  - url: https://github.com/astral-sh/uv/releases/download/0.12.2/uv-x86_64-unknown-linux-gnu.tar.gz
    sha256: d66e96b5f1ca3b99806eee283a8125d33a0bd669e6e6d9bc4ab7ffda63c41bf4
    format: tar_gz
    archive_path: uv-x86_64-unknown-linux-gnu/uv
    destination: /usr/local/bin/uv
    mode: "0755"
```

The configured base must be digest-pinned Linux/amd64 and provide Bash,
Node.js 24, `apt-get`, and the Debian behavior needed by the standard Rush
bootstrap. The supported pattern is a pinned `node:24-bookworm-slim` image.
Rush Delivery runs capability/version preflight before contacting project
download URLs.

Toolchain metadata v1 requires 1–16 ordered downloads and keeps legacy
execution. Metadata v2 requires `run_as` and accepts 0–16 ordered downloads.
Each download has:

- an HTTPS URL without userinfo, query, fragment, credentials, or interpolation;
- a lowercase SHA-256 digest;
- `raw` or `tar_gz` format;
- one normalized `archive_path` exactly when using `tar_gz`;
- a unique direct child of `/usr/local/bin` as its destination; and
- executable mode fixed to the string `"0755"`.

See the schema for the exact syntax. Unknown fields are rejected. Shells,
commands, environment maps, package-manager hooks, arbitrary destinations, and
secret injection are not part of this metadata.

## Run Rush as an Unprivileged User

For an identity-only opt-in, create this file at `.dagger/toolchains/rush.yaml`:

```yaml
# yaml-language-server: $schema=https://bootstraplaboratory.github.io/rush-delivery/schemas/v0.12.0/rush-toolchain.schema.json
version: rush-delivery-rush-toolchain/v2
base_image: node:24-bookworm-slim@sha256:65932751ed4073ed02f5c04e494e4b2572a891b7dbea0568a863dc80341bf848
platform: linux/amd64
downloads: []
run_as:
  uid: 1001
  gid: 1002
```

The pair must be numeric, positive and supported by the selected base. You
can use different UID and GID values. The pinned base's existing `node`
account is compatible with `1000:1000`. Rush Delivery reuses an existing
account only when its primary group, other memberships, home and privileges
are compatible. Otherwise it creates a dedicated account if the requested
IDs are available, or stops before running project code. It never silently
switches back to root.

Rush Delivery starts with a trusted base. It installs system prerequisites
and verified tools and prepares the account before copying the checkout.
The first repository-owned Rush invocation (including Detect before
install) already runs under the selected account. The same identity is used
for install hooks, the Rush lifecycle, repo-owned validation steps,
Rush-backed archive packaging and npm release commands. The account owns
the Dagger copy of the checkout (including Git metadata), has a private
home under `/home`, and can write normal Rush and home-cache paths.
Do not project a different `HOME` into this workspace.

Changing the host runner user, setting `HOME` alone, or setting `USER` in
the OCI Dockerfile does not change the effective UID/GID of Rush subprocesses.
Independent validation service images, the Deploy executor, OCI scanners
and the final runtime image keep their own execution boundaries. Choose
trusted bases, dependencies and project commands: this is not a sandbox for
hostile source. See the [mixed Node/Python tutorial](../tutorial/mixed-node-python-toolchain)
to verify the identity inside a project test before rollout.

## Download And Extraction Guarantees

Rush Delivery transfers each URL in a framework-owned, digest-pinned helper
container. It enforces HTTPS on the first request and every redirect, at most
five redirects, a 30-second connection timeout, a 300-second total timeout, and
a 256 MiB compressed-byte limit.

The declared SHA-256 is verified before extraction or installation. For a tar
archive, the named member must occur exactly once, be a regular file rather
than a link, and declare no more than 256 MiB before extraction. The extracted
file is checked again for regular-file/link status and size, then copied to its
fixed destination with mode `0755`.

Download data never becomes a module-process string. No workflow/deploy host
environment, runtime file, application-image provider value, or arbitrary
secret is supplied to project toolchain construction.

## Lifecycle And Cache Identity

Configured metadata produces `rush-delivery-toolchain-image/v2`. The toolchain
image hash includes the internal bootstrap spec version, pinned base, platform,
every field of every download in order, and the framework's fixed Rush
bootstrap. It does not include `run_as` or distinguish metadata versions
with identical bootstrap inputs. Reordering downloads or changing a checksum
changes the toolchain image reference. The separate
[Rush install cache](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/docs/providers.md#rush-cache-providers) uses the execution
pair in its image name, so switching IDs starts with a cold install cache.

The installed tools are available before Rush install, Detect, Build,
validation, Rush-requiring Package work, and npm package Release. OCI-only
Package work does not construct a Rush toolchain it does not use.

Provider behavior remains the same:

- provider `off` builds the configured image in the current Dagger run;
- `github` with `lazy` pulls by spec hash, builds on miss, and publishes after a
  trusted successful path; and
- `github` with `pull-or-build` pulls or builds locally without publishing.

Toolchain-provider registry credentials remain explicit framework capabilities.
They do not become toolchain environment variables and are never hashed.

## Safe Update Procedure

1. Select the upstream release and `linux/amd64` asset from an authenticated
   operator workstation.
2. Download the asset independently and calculate SHA-256. Do not copy a digest
   from an untrusted mirror or from the same transport without verification.
3. For `tar_gz`, list the archive and record the exact regular-file member.
4. Update URL, checksum, archive path, and destination together in a reviewed
   change.
5. Validate metadata before a build:

   ```sh
   dagger -m github.com/BootstrapLaboratory/rush-delivery@v0.12.0 \
     call validate-metadata-contract --repo=.
   ```

6. Run a provider-off validation and assert the tool's version before the first
   package command that needs it.
7. In a trusted non-production run, use the normal `lazy` toolchain provider to
   populate the new content-addressed cache. PR jobs can then use
   `pull-or-build` without write permission.
8. Promote the same reviewed metadata to production. Do not copy a cache tag
   between different metadata hashes.

## Failure Guide

| Failure                               | Meaning                                                  | Operator action                                                                                                              |
| ------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Base preflight fails                  | The selected base is outside the Node 24 Debian contract | Choose a supported digest-pinned base; do not add arbitrary bootstrap commands                                               |
| HTTPS/redirect/timeout/size failure   | Transfer did not satisfy framework bounds                | Verify upstream availability and asset size; mirror only under an approved HTTPS origin and update the URL/checksum together |
| Checksum mismatch                     | Downloaded bytes are not the reviewed asset              | Stop; inspect upstream provenance or compromise before changing the digest                                                   |
| Member missing/duplicated/not regular | Archive layout or type is unsafe or changed              | Inspect the new archive independently and update to one exact regular member                                                 |
| Tool missing in Rush scripts          | Destination or selected metadata is wrong                | Validate `.dagger/toolchains/rush.yaml` and run provider off to avoid a stale provider diagnosis                             |
| Provider auth error                   | Cache registry capability failed                         | Fix provider credentials/permissions; do not treat auth failure as a cache miss                                              |

For account collisions, Git ownership, home conflicts or cache restoration
failures see the [upgrade troubleshooting table](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/docs/upgrade-v0.12.0.md#opt-in-only-where-needed).

Follow the [mixed Node/Python tutorial](../tutorial/mixed-node-python-toolchain)
for a complete first rollout and the [upgrade guide](../upgrade-v0-12-0) for
compatibility and recovery.
