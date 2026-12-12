---
title: "Mixed Node/Python Toolchain"
sidebar_label: "Mixed Node/Python Toolchain"
---

Run a customer-distributed image's Rush build and tests as an unprivileged user
without changing the image's runtime `USER` or the managed services workflow.
This tutorial uses the public mixed repository: the package-only Rush project
`matrix-worker` and its dependency `identity-lib` run a Python ownership check;
`control-plane-api` stays managed and is not selected.

Use an ordinary user on a machine that can run Dagger CLI and engine
`v0.21.12`. The tutorial runs Python **inside** the Rush container; it needs
network access for public dependencies and tool downloads, but no host Python,
registry credentials or signing keys. Use your already configured engine
access; do not change the CI runner's user or socket permissions for this feature.

## 1. Run the Complete Public Example

From the Rush Delivery source checkout at the supported tag (or the approved
candidate checkout before publication), run:

```sh
bash test/scripts/run-rush-toolchain-engine.sh --consumer smoke
```

The harness checks the CLI and engine handshake, creates a disposable mixed
checkout, and calls the same metadata validation and explicit packaging
commands shown below. Success includes
`Rush consumer passed: fresh matrix-worker 1001:1002` and the fixture SHA.
The disposable checkout and export are cleaned up. The harness asserts that
the dependency and worker completed all four Rush commands, their build
outputs match their sources, and the managed project was not built.

## 2. Configure Your Rush Toolchain

First [upgrade the consumer pins](../../upgrade-v0-12-0). If you already have
a v1 toolchain, keep its reviewed base, platform and **complete ordered
download tuples**. Change `version` to v2 and add `run_as`. The example
uses the same `uv` download as the v1 toolchain:

```yaml
# yaml-language-server: $schema=https://bootstraplaboratory.github.io/rush-delivery/schemas/v0.12.0/rush-toolchain.schema.json
version: rush-delivery-rush-toolchain/v2
base_image: node:24-bookworm-slim@sha256:65932751ed4073ed02f5c04e494e4b2572a891b7dbea0568a863dc80341bf848
platform: linux/amd64
downloads:
  - url: https://github.com/astral-sh/uv/releases/download/0.12.2/uv-x86_64-unknown-linux-gnu.tar.gz
    sha256: d66e96b5f1ca3b99806eee283a8125d33a0bd669e6e6d9bc4ab7ffda63c41bf4
    format: tar_gz
    archive_path: uv-x86_64-unknown-linux-gnu/uv
    destination: /usr/local/bin/uv
    mode: "0755"
run_as:
  uid: 1001
  gid: 1002
```

Save this as `.dagger/toolchains/rush.yaml` in the consumer repository. If
the pinned base already provides every tool your scripts need, use the
[identity-only configuration](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/docs/rush-toolchain.md#run-rush-as-an-unprivileged-user)
with `downloads: []`. Do not replace your existing dependencies or install
hooks with this example. Rush still owns the project graph and commands.

## 3. Check Ownership Inside the Project

Here is the [probe used by the public fixture](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/test/fixtures/rush-consumer-temp.py).
Save it as `identity/temp.py` at the consumer repo root. It tests numeric
effective IDs and actual file ownership, without pytest or third-party
Python dependencies.

```python
"""Synthetic positive-ID check, independent of the client project and pytest."""

import os
from pathlib import Path
from tempfile import TemporaryDirectory

ids = (os.geteuid(), os.getegid())
with TemporaryDirectory(prefix="rd-python-") as directory:
    temp = Path(directory)
    if min(ids) <= 0:
        raise SystemExit("RD_PYTHON_TEMP_REFUSED_ROOT")
    file = temp / "probe"
    file.write_text("ok", encoding="utf-8")
    for entry in (temp, file):
        state = entry.stat()
        if (state.st_uid, state.st_gid) != ids:
            raise SystemExit("RD_PYTHON_TEMP_WRONG_OWNER")
    file.rename(temp / "renamed")
Path("python-identity.log").write_text(f"{ids[0]}:{ids[1]}\n", encoding="utf-8")
```

For a project under `apps/<name>`, append this command after its normal
tests so it runs from the project directory:

```sh
uv -q run --no-project --no-config --managed-python --python 3.12.11 -- python -I ../../identity/temp.py
```

Use the project's own locked test environment instead when adopting this in
production. In the example, `uv -q` suppresses download progress on stderr,
which Rush would otherwise classify as a warning on first install.
`python-identity.log` is a test receipt, not a deployment artifact. For
production checks, keep receipts out of the image build context or exclude
them with your Docker ignore rules.

## 4. Validate and Package the Worker Without Publishing

Run from the root of a **clean, committed consumer checkout**, with
`matrix-worker` configured as in the
[mixed-repository OCI tutorial](../oci-application-images/package-only-images).
Replace the target string with your own Rush package name if different.
For a pre-tag candidate set `MODULE` to the approved absolute checkout path.
Keep credentials and private runtime files outside this checkout, including
ignored files. For everyday local runs from existing working trees, prefer the
[bounded launcher](../../local-copy-source-imports).

```sh
set -eu
MODULE=github.com/BootstrapLaboratory/rush-delivery@v0.12.0
GIT_SHA="$(git rev-parse HEAD)"
OUT="$(mktemp -d)"

dagger -m "$MODULE" call validate-metadata-contract --repo=.
dagger -m "$MODULE" call build-and-package-oci-artifacts \
  --repo=. --targets-json='["matrix-worker"]' --git-sha="$GIT_SHA" \
  --application-image-provider=off --dry-run=true export --path="$OUT/planned"
```

Inspect the export rather than the host checkout:

```sh
test "$(cat "$OUT/planned/apps/matrix-worker/python-identity.log")" = 1001:1002
cat "$OUT/planned/.dagger/runtime/package-manifest.json"
```

The manifest should use `rush-delivery-package-manifest/v2`, list only
`matrix-worker`, and record `status: planned` with `source_revision` equal
to `$GIT_SHA`. There is no live digest, registry reference or evidence.
This does not prove registry access, a clean scan or a valid signature. Run
the managed pipeline separately with its existing selection.
Remove the disposable export when you no longer need its build outputs.

## 5. Roll Out to CI

Move the passing configuration into the pinned pipeline. Initially keep
providers off to diagnose identity and workspace permissions independently.
When using registry-backed Rush caches, use `pull-or-build` for PRs and
reserve `lazy` for trusted jobs that may publish. The first run with this
UID/GID has a new install-cache image, even if the bootstrap image is warm.
See [cache coordinates and permissions](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/docs/providers.md#rush-cache-providers)
and [safe rollback](https://github.com/BootstrapLaboratory/rush-delivery/blob/v0.12.0/docs/upgrade-v0.12.0.md#roll-back-safely).
