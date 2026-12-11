---
id: "upgrade-v0-10-0"
title: "Upgrade To v0.10.0"
sidebar_label: "Upgrade To v0.10.0"
description: "Align the runtime and handle rejected image scans privately."
---

Pin the Rush Delivery Action and module to the same release. Use **Dagger
CLI v0.21.12 with engine v0.21.12**, including custom runners. Rebuild the
devcontainer or upgrade both binaries before switching the module pin. Verify
the handshake and exact response with `dagger --progress=plain call -m
github.com/BootstrapLaboratory/rush-delivery@v0.10.0 ping`:
`rush-delivery ready`. A TypeScript SDK constructor failure before this
response is a runtime startup problem; editing target YAML will not fix it.

No existing project needs to edit its `.dagger` configuration. Filesystem
targets and provider-off planning keep their old shapes. OCI scans reject
unrated results by default; only the interpretation and reporting of a valid
Unknown have changed. An explicit `artifact.scan.on_unknown: allow` records
`evidence.scan.on_unknown: "allow"` on successful handoffs. Use the new
Deploy reader for these bundles: older strict readers can reject that field.
Previously successful v0.9.1 bundles remain readable. Use the
[versioned schemas](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.10.2/schemas/v0.10.0/) for editor validation.

## Retrieve the original report on a live failure

For runnable commands with the sample repository, see the
[clean-checkout and restored-Build examples](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.10.2/docs/upgrade-v0.10.1.md#recover-the-original-report-from-a-clean-checkout).

The Action and `rush-delivery-local -- ... workflow` create an owner-only
directory outside the source tree when live OCI is selected. The Action
output `scan-evidence-dir` identifies it for a subsequent trusted step with
`if: failure()`. The standalone launcher prints the directory on stderr.
For a split Package command, use the matching release launcher and supply
the socket **as part of the original invocation**:

```bash
# BUILT_DIR is the trusted directory exported by build-deploy-targets.
export MODULE GIT_SHA DEPLOY_ENV_FILE BUILT_DIR
rush-delivery-local --with-scan-evidence "$BUILT_DIR" bash -c '
  exec dagger -m "$MODULE" call package-deploy-targets --repo="$BUILT_DIR" \
    --ci-plan-file="$BUILT_DIR/ci/oci-plan.json" --git-sha="$GIT_SHA" \
    --dry-run=false --application-image-provider=ghcr \
    --deploy-env-file="$DEPLOY_ENV_FILE" \
    --scan-evidence-socket="$RUSH_DELIVERY_SCAN_EVIDENCE_SOCKET"'
```

Use the same option with `build-and-package-deploy-targets` or `workflow`.
On rejection the command still exits nonzero. Inspect the reported directory
privately: `sha256sum -- "$dir/control-plane-api.grype.json"` hashes exactly
the scanner's bytes. Compare only the safe counts and failure stage with
colleagues. `retained` means the receiver verified the SHA-256 and atomically
saved an owner-readable file. `no-report` means the scanner did not return a
file. If a failed scanner left a partial report, it can still be retained,
but it is never counted or used to pass the gate. `no-private-destination`
means a bare call had nowhere to save the available report;
`retention-failed` means a write or receipt failed. Neither overrides the
original policy decision. Rerunning Package generates new evidence.

The private receiver limits a report to 64 MiB. A larger file produces
`retention-failed`; the original failed scan still blocks the release.

Set `RUSH_DELIVERY_EVIDENCE_ROOT` locally or the Action's
`scan-evidence-root` input to an existing protected parent outside checkout,
build and runtime mounts. Retained files stay there until the owner removes
them; hosted runner storage disappears at job end. If retention is required,
copy to your approved access-controlled store before job teardown; never
upload raw reports as ordinary CI artifacts or include them in Deploy.
