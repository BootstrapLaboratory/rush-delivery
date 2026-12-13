# Launcher checksums

For the beta candidate, see [verifying a consumer lock before delivery](../verify-lock/README.md) for the CLI, launcher workspace and two-job GitHub contract.

The candidate composite Action requires Bash, Node and Python 3.8 or later.
It reuses the exact beta.32 CLI on PATH or installs a checksum-pinned binary
on Linux amd64/arm64. The flags and non-bounded `extra-args` are quoted
argument lists, not host shell programs. Bounded imports use the launcher's
Dagger script. The Action returns the CLI's stdout via `output`; failures
report a stage and recognized scan totals when available, without replaying
private subprocess output. Optional summaries contain a result and, when
available, a trace link rather than the command or its inputs.

The [source launcher](rush-delivery-local) doubles as the standalone asset.
The [checksum manifest](launcher-checksums.json) distinguishes the bytes in
this checkout (`bundled`) from an already published download. Both can be
checked offline in a source archive without Git history.

For an unreleased launcher change, set `bundled` to `unreleased` and record
the result of `sha256sum github-action/rush-delivery-local` under that key.
Keep existing versioned hashes and the install instructions for the
[released launcher](../docs/local-copy-source-imports.md) unchanged.

The launcher and Action consult the workflow's
target selection before starting automatic private scan recovery. A live
filesystem-only run with a globally named OCI provider does not need an
evidence directory or receiver. If the selection changes to live OCI after
the probe, the workflow stops before packaging instead of proceeding without
the required socket. Rerun against the intended source and deploy tags. Pin the
launcher and module to the same release; see the [upgrade guide](../docs/upgrade-v0.12.0.md).

Prefer typed inputs. When using the trusted `extra-args` escape hatch, pass
only additional flags and side-effect-free values: the probe and the real
workflow can evaluate them separately. Run commands with side effects in
their own CI step, not in an argument substitution. The framework executes
Build, Package and Deploy only in the workflow, never in the probe.

The Action prepares env files and its default runtime bundle in a fresh
private directory outside local imports. If the runner temp is inside the
checkout, it tries an external `TMPDIR`, then the system temp. This choice is
independent of `scan-evidence-root`: a directory-only workflow needs no
report storage. Supply private env files, runtime bundles and mapped private
files from outside the imported source. The prepared paths remain available
to later trusted steps through the Action outputs; on persistent self-hosted
runners, clean the returned `input-dir` after the last such step. Caller-owned
runtime directories and retained reports have independent lifetimes.

For a release, key the final checksum by its exact tag, set `bundled` to that
tag and remove the `unreleased` entry. Update the install guide and the
[OCI tutorial](../docs/tutorial/oci-application-images/README.md) to use the
same tag and checksum. Run `npm test` before tagging. After publication the
[release smoke](../.github/workflows/release-smoke.yml) checks the downloaded
asset byte-for-byte against the tagged launcher.
