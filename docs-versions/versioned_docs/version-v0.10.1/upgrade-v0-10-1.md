---
id: "upgrade-v0-10-1"
title: "Upgrade To v0.10.1"
sidebar_label: "Upgrade To v0.10.1"
description: "Recover rejected scans privately and deploy large successful reports."
---

Pin the Action, remote module and standalone launcher to v0.10.1. Keep Dagger
CLI **and engine** on v0.21.12. Existing projects do not need to change
`.dagger`. The Grype policy and v2 handoff format have not changed. A
successful scan can exceed 128 MiB: Package and live Deploy now compare
the raw-byte SHA-256 inside the engine without fetching the whole report
through the Dagger API. A digest mismatch still blocks Deploy.

## Recover the original report from a clean checkout

Complete the [registry and key setup](../tutorial/oci-application-images/registry-and-cosign-bootstrap)
and install the [checksummed launcher](../local-copy-source-imports). In the
sample checkout set `DEPLOY_ENV_FILE` to the absolute path of the protected
provider env file outside the repository. Run this **instead of** the normal
Package command when you need private evidence on failure:

```bash
export MODULE=github.com/BootstrapLaboratory/rush-delivery@v0.10.1
export GIT_SHA="$(git rev-parse HEAD)"
export DEPLOY_ENV_FILE
export PACKAGE_DIR="$(mktemp -d)/packaged"
rush-delivery-local --with-scan-evidence "$PWD" bash -c '
  exec dagger -m "$MODULE" call build-and-package-deploy-targets \
    --repo=. --ci-plan-file=ci/oci-plan.json --git-sha="$GIT_SHA" \
    --dry-run=false --application-image-provider=ghcr \
    --deploy-env-file="$DEPLOY_ENV_FILE" \
    --scan-evidence-socket="$RUSH_DELIVERY_SCAN_EVIDENCE_SOCKET" \
    export --path="$PACKAGE_DIR"'
```

For split stages, first [export and restore the trusted Build output](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.10.1/docs/tutorial/oci-application-images/04-publish-and-inspect.md#standalone-package-requires-a-restored-build).
Set `BUILT_DIR` to its absolute path. Use the same module, source SHA,
provider setup and a new export destination:

```bash
export BUILT_DIR
export PACKAGE_DIR="$(mktemp -d)/packaged"
rush-delivery-local --with-scan-evidence "$BUILT_DIR" bash -c '
  exec dagger -m "$MODULE" call package-deploy-targets \
    --repo="$BUILT_DIR" --ci-plan-file="$BUILT_DIR/ci/oci-plan.json" \
    --git-sha="$GIT_SHA" --dry-run=false --application-image-provider=ghcr \
    --deploy-env-file="$DEPLOY_ENV_FILE" \
    --scan-evidence-socket="$RUSH_DELIVERY_SCAN_EVIDENCE_SOCKET" \
    export --path="$PACKAGE_DIR"'
```

On rejection the command exits nonzero. Read the directory announced on
stderr: `control-plane-api.grype.json` contains the exact bytes when the
status is `retained`. The durable parent (`RUSH_DELIVERY_EVIDENCE_ROOT` or
the Action's `scan-evidence-root`) must already exist, outside all source,
build and runtime mounts. It may have a long path or spaces. A short private
IPC directory is removed separately. Raw rejected reports up to **64 MiB**
can be retained. `no-report`, `no-private-destination` and `retention-failed`
are not clean scans. Never rerun Package to recover the original bytes.

Live first-party workflow wrappers request recovery automatically. On GitHub
Actions use a trusted step with `if: failure()` and the Action step's
`outputs.scan-evidence-dir`; check the file exists before copying it into
approved access-controlled storage. Remove local reports when no longer
needed. Hosted storage disappears at job end. Share counters and the failure
stage, never raw reports, credentials or private image data.

Host Node.js is optional. On minimal Linux/macOS Dagger hosts without it,
the launcher uses the configured CLI/engine to build its embedded receiver
in a digest-pinned Go image (no network module downloads), exports the binary
to a private temporary directory and runs it without provider credentials.
The first build needs the image in the engine's cache or mirror. This is
separate from the Node image used **inside** Dagger for scan assessment and
evidence checksums. See the [tool inventory](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.10.1/docs/oci-application-images.md#tool-and-cosign-mode).
