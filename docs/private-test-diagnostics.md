# Recover logs from a failed managed Rush test

Candidate feature for the beta.32 module, not part of v0.12.0. Use this when
`build-and-package-deploy-targets` has an authorized matching test-service
profile. You do not need a receiver to run the test. Without one you still
get a failure at `rush-test` and recognized package names, but no raw logs.

## Give one invocation a private destination

Use a trusted Linux machine, the candidate CLI/engine pair, Node 24, and a
checkout of **Rush Delivery** at the same revision as the module. In a first
terminal, substitute your consumer and framework paths:

```sh
consumer=$(realpath /path/to/consumer)
framework=$(realpath /path/to/rush-delivery)
store=$(mktemp -d /tmp/rd-private-tests.XXXXXXXX)
node "$framework/tools/test-diagnostics/receiver.mjs" "$consumer" "$store"
```

The foreground receiver prints one Unix socket path. Keep it running. The
storage root must be a real, operator-owned 0700 directory outside the consumer
checkout; do not use an artifact, cache, shared, or automatically uploaded
directory. Use a new receiver for each run. In a second terminal:

```sh
cd /path/to/consumer
dagger -m "$RUSH_DELIVERY_MODULE" call build-and-package-deploy-targets \
  --repo=. --ci-plan-file="$CI_PLAN_FILE" --git-sha="$(git rev-parse HEAD)" \
  --application-image-provider=off --dry-run=true --allow-test-services=true \
  --test-diagnostics-socket="$PRIVATE_TEST_SOCKET"
```

Set `PRIVATE_TEST_SOCKET` to the printed path. If your profile requires
an OCI endpoint, **also** pass `--test-engine-socket="$TEST_ENGINE_SOCKET"`.
Those sockets serve different purposes. Do not pass a shared runner API unless
you intend to grant its authority to project tests. The diagnostics socket
must not be a Docker or scan-evidence socket. Do not put any socket in YAML.
There is no automatic integration or upload by the GitHub Action.

Stop the receiver with Ctrl-C when the call finishes (it also expires after
30 minutes). A successful test, an unmatched profile, or setup failure does
not send logs. On test failure the framework attempts a single private delivery;
it never exports a successful Package directory. A missing receipt is not a
successful test. If the receiver refuses or times out, the error preserves
`rush-test` and adds `diagnostics-unavailable`. Abrupt loss of the Dagger
session may preclude collection entirely.

## Read the receipt privately

Look under the root you created for `run-*/<invocation-uuid>.json`.
The receiver creates owner-only directories and files (0700/0600), accepts one
complete, digest-checked request, and never overwrites a receipt. The envelope
has `version: 1`, `run`, `operation: "test"`, `limited`, and `packages`.
Each package has its full Rush name (including scope), `combined`, and
`stderr`. **Combined means stdout plus stderr**, not stdout alone. For
example, to recover stderr in a private local file, not in the CI console:

```sh
# In an operator-owned, private directory; use a new file.
(umask 077; set -C -o pipefail; jq -er --arg p '@acme/service' \
  '.packages[] | select(.name==$p) | .stderr.base64 // empty' \
  "$RECEIPT" | base64 -d > stderr.private)
```

Check the state before interpreting bytes:

| State | Meaning |
| --- | --- |
| `complete` | All available bytes (including an empty file). |
| `truncated` | First 64 KiB; the source was larger. |
| `missing` | No file at the expected Rush path. |
| `unchanged` | The bounded contents match the pre-test snapshot; no stale bytes returned. |
| `unavailable` | Unsafe path, link, unreadable file or other indeterminate result. |

Only known Rush failure-summary headers for this `test` are considered, not
arbitrary pytest output. A failed dependency can be reported even if not a
plan root. An unrecognized Rush format, signal or early exit can leave the
package list empty. At most 32 distinct packages and two streams per package
are retained; `limited: true` indicates additional recognized failures.
There is a 6 MiB wire limit, a 10 s client request deadline, and a 20 s
framework wait for collection. A transport timeout can leave a completed
private receipt even when the acknowledgement was not received; inspect the
private directory rather than retrying publication.

Treat all recovered bytes as sensitive, including temporary copies. Nothing
auto-uploads them or deletes a completed receipt. Delete the receipt and
decoded copies as soon as the investigation ends; in CI use job-owned
ephemeral storage and an always-run cleanup, including cancellation. Do not
cache, publish, or paste them into tickets. After a hard kill inspect the
private run directory for unfinished files before removing it.

## Trust boundary

The receiver socket reaches a pinned framework helper only after a failed test.
The helper reads read-only before/after snapshots with no project code,
release environment or test engine mounted. Tests and services get no
diagnostics endpoint or storage path. An authorized project **can** print or
transmit any test credential it was given; this mechanism is not a sandbox
against intentional exfiltration. Protect the Dagger engine and its internal
snapshots, the host user, and the registry/CI identities separately. Public
failure transcripts are not a substitute for private evidence.
