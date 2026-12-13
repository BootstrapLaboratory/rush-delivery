---
id: "upgrade-v0-12-0"
title: "Upgrade To v0.12.0"
sidebar_label: "Upgrade To v0.12.0"
description: "Upgrade safely and opt in to unprivileged Rush execution."
---

These are migration instructions for v0.12.0. Until the tag and checksummed
launcher are published, qualify an approved local checkout or exact candidate
commit; do not install the candidate in production.

## Upgrade existing workflows first

1. Keep both Dagger CLI and engine at `v0.21.12`. Advance the Action, remote
   module and [verified launcher](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/docs/local-copy-source-imports.md#install-the-versioned-launcher)
   together. Update editor hints to the [exact v0.12.0 schemas](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/schemas/v0.12.0).
2. Keep the existing Rush toolchain configuration on the first run. A missing Rush toolchain file
   and a valid v1 file retain legacy execution and cache coordinates. No entrypoint,
   mesh, managed or package-only selection, artifact manifest, or scan-policy
   migration is required for v0.11.0 consumers. If upgrading from an earlier
   version, follow the [v0.11.0 migration](../upgrade-v0-11-0) too.
3. If you pin exact SLSA identities, allow builder
   `https://github.com/BootstrapLaboratory/rush-delivery@v0.12.0` and build type
   `https://bootstraplaboratory.github.io/rush-delivery/build-types/oci-image/v0.12.0`
   for new publications. Keep accepted historical identities and verification
   keys for content already published; do not replace exact policies with a wildcard.
4. Run existing managed and package-only dry runs with their original
   selections and inspect the planned artifacts. `call ping` confirms
   startup only.

**If you use the registry-backed Rush install cache**, check `cache.paths`
before the first run, even if you are not enabling `run_as`. Each declared
path must be inside the checkout, must not be the checkout root, and must not
be a symbolic link or pass through one. For example, if `deps` links to
`common/temp/node_modules`, declare `common/temp/node_modules` directly
and choose a fresh `cache.version` so the old archive is not restored under
the new path list. If the destination is outside the checkout, remove that
entry and use only in-checkout dependency paths, or disable the install-cache
provider. Ordinary links *inside* a cached tree (such as pnpm links) are
preserved. Overlapping real directories can keep their existing declarations
and tag; no cache purge is needed.

## Opt in only where needed

Use the [toolchain guide](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/docs/rush-toolchain.md#run-rush-as-an-unprivileged-user)
and [mixed Node/Python tutorial](../tutorial/mixed-node-python-toolchain).
The setting is repository-wide for Rush subprocesses and does not change the
Dockerfile's runtime `USER`. Keep your reviewed checksummed tools when
migrating v1 to v2. Pick a compatible UID/GID on the pinned Debian Node 24
base; they need not equal your host or deployed IDs.

Test provider off first. Then, if your pipeline uses a registry-backed install
cache, expect one cold install for each new UID/GID pair. An identical
bootstrap can reuse its toolchain image. Keep the existing `cache.version`
unless intentionally changing the cache inputs; the execution pair changes
the install-cache **image name**, not its tag. Grant access to the new image
before enabling the provider. See [policy and permissions](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/docs/providers.md#rush-cache-providers)
for PR read-only and trusted publishing paths.

The explicit package-only Build+Package command does not use a
provider-backed Rush install cache. Test the cache on a supported entrypoint
such as `validate` or `workflow`, not by interpreting an OCI dry run as a
cache hit.

| Symptom                                | Check before retrying                                                                                                                                                                                                                                                                       |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Account or primary group conflict      | Use the documented pinned base and an unused pair, or the compatible existing Node pair `1000:1000`. Do not grant sudo or additional groups.                                                                                                                                                |
| Git rejects workspace ownership        | Confirm Git runs from Rush's Dagger-owned checkout, not a separate mount. Reproduce provider off; do not add global `safe.directory=*` or chown the host.                                                                                                                                   |
| `HOME` conflict, or a tool resets home | Remove the conflicting projection and verify both effective IDs and home inside the failing project command. Use the provisioned account's writable home, including in login shells.                                                                                                        |
| Cache restore or registry failure      | Distinguish auth/permission errors from a missing image. Confirm the pair, tag and declared paths; test with the install-cache provider off to isolate it. If replacing a stale snapshot, use a fresh explicit cache tag for the same pair; never promote legacy or another pair's archive. |

## Roll back safely

Revert the opt-in metadata and pins **together** before an old module reads
the checkout. Restore the exact previous v1 toolchain file, or remove the
v2 file if there was no toolchain before. Also restore the Action, module,
checksummed launcher, schema hints and any changed cache version or provider
coordinates. The old module cannot parse v2; switching the tag alone fails.
Projects whose tests require positive IDs will no longer satisfy that
requirement under legacy root execution: suspend that path or use a known
good unprivileged pipeline rather than weakening the test.

Keep old and new caches separate; do not rename, copy or delete a cache just
to roll back. Verify the previously working managed selection with providers
off. Preserve published manifests by digest, signatures, evidence and
historical verification allowlists. Rolling back CI is not rolling back an
application: for the latter select a previously verified digest.
