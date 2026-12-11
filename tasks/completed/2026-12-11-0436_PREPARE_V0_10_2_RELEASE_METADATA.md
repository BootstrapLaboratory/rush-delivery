# Prepare the v0.10.2 candidate

- [x] Freeze the published v0.10.1 documentation and sidebar from its Git tag
      before changing the current docs. Do not rewrite older snapshots.
- [x] Promote the tested launcher checksum, consumer pins, builder identity,
      schema URLs and exact-version snapshot; retain the v0.10.1 checksum.
      Keep Dagger v0.21.12, consumer metadata shapes and the npm lockfiles.
- [x] Publish an upgrade guide in the source docs and both site trees; explain
      target-based evidence selection, private input staging, and recovery.
- [x] Validate checksum and schema continuity, test and typecheck, build both
      sites and run local preparation with real Syft/Grype before remote CI.

Local checks passed: 471 direct non-root tests, TypeScript, both site builds,
and real Syft/Grype preparation (no publication). The IPC cleanup fixture
now publishes its readiness marker atomically and passed 15 isolated runs.

The qualification record for the committed SHA belongs to PR #12 and its
GitHub workflow runs, not a follow-up edit that changes the tested commit.
Require direct CI, real Action smoke and live OCI acceptance including registry
cleanup on that SHA. Merging, qualifying a distinct merge SHA, tagging,
publishing the launcher asset and post-tag download verification are separate
release operations.
