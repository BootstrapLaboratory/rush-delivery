# Qualify the Dagger v1 beta.32 migration on an isolated branch

Base: `0ede2ba`. Decision experiment only: no tag, release, push or live consumer credentials. Keep stable v0.21.12, its state volume and the disposable-services roadmap unchanged. A failure before a workload starts is a failed prerequisite, not a workload test result.

- [x] Check the actual consumer CLI, module discovery and TypeScript SDK on a cold engine. Compare legacy ingress with the native v1 module format. Verify ping and self-check.
- [x] Run host contracts and type checking with generated candidate bindings; verify a clean Git archive inside Dagger. Validate both documentation sites.
- [x] Qualify the launcher, remote module, Action, provider-off, managed and package-only package, security gates, disposable test socket and private synthetic OCI/sign/readback/deploy paths. Keep unavailable remote/release checks separate from local evidence.
- [x] Document precise blockers, migrations required and go/no-go. Never substitute unit success or the standalone socket probe for an actual consumer call.

All beta CLI invocations (including help) must use an explicit isolated engine and leave-old-engines protection. Verify the stable engine ID and volume after cleanup. Stop for owner review before changing a public invocation contract or widening permissions.

The [integration decision and exact-SHA gates](2026-12-12-1221_STABILIZE_DAGGER_BETA32_BEFORE_MANAGED_TEST_SERVICES.md#phase-7-decision-record--integrated-feature-candidate-2026-12-13-utc)
supersede the initial spike as evidence for the feature branch. The integrated
code (`88c8e86`) passed all four hosted gates on 2026-12-13; no release was
made. The results below describe the original experiment, not the integrated runtime.

## Initial decision record — do not promote beta.32 to the supported default

The transport fix is real; the migration is **not** a drop-in version bump.
The host-checkout immutability assertion is a release blocker, not an
expected failure to waive. No production credentials, client sources or
client-hosted Actions jobs are needed to reproduce it.

| Surface | Observation |
| --- | --- |
| Runtime identity | Official Linux amd64 CLI `v1.0.0-beta.32`, engine handshake `v1.0.0-beta.32+1a5c6d85`; provisioned separately by digest `sha256:69a81f87f91fcf185f04500a6b3509dd00a5a6d0728c85032ee3edcfd9c380a0`. |
| Legacy ingress | Cold legacy module ping succeeded; the existing self-check did not (missing legacy generated `sdk` directory). |
| Native module | Migrated to TOML, generated and committed SDK/dispatch, pinned the SDK generator, reserved stdout for JSON and updated symlink handling. Native ping and strict type checking passed. |
| Phase 3 socket | Python Docker SDK D1–D6 and attached exec passed through the explicitly supplied socket in the selected Rush test. Missing-input/forced-failure controls and EOF checked separately. This was our fixture, not the client's 3,027 tests, and not a released managed test-services feature. |
| Package selection | Both real public calls returned a planned v2 manifest for the supplied 40-character revision: exactly `control-plane-api` for managed, exactly `matrix-worker` for package-only. Both used provider off. |
| Real scan, no publication | The mixed maintainer preparation gate validated SPDX, Grype and scan policy. Progress/silent diagnostics, Cosign preflight and evidence-symlink engine checks passed. None of these signed or published an image. |
| Bounded import | The old launcher failed before deploy: `dagger shell -m ...` is a terminal command in v1. A direct `-m ... -c SCRIPT` and positional script file both worked. The branch ports those invocations, including Action preparation, without dropping source exclusions. |
| Ordinary consumer checkout | **Fail.** With the CLI working directory inside the fresh mixed consumer, metadata validation exited 0 with no changes; explicit provider-off packaging exited 0 but created **`dagger.lock`**. A recursive before/after comparison including modes, ownership and file bytes identified that path alone. The released workflow promises not to mutate the checkout. The old generic `--lock=frozen` suggestion is not accepted by this candidate CLI. |
| External gates | A hosted composite Action and a remote module at this candidate SHA have not run. No private-registry publish/sign, by-digest readback of image/SPDX/SLSA, live OCI deploy or client zero-skip run was performed. No authorization to publish or tag is implied. |

### Reproduction and follow-up

Final local verification (code commit `00512df`): direct `npm test` **503 passed, 0 failed, 0 skipped**; clean archive self-check **passed**, including frozen install, both TypeScript compilations and the framework suite. Astro and Docusaurus checks **passed**. The fixed filesystem harness completed actual synthetic Deploy, Action preparation, changed-selection refusal before Build and invalid-contract refusal before Detect. This devcontainer runs the CLI as root; project process UID and non-root CLI host coverage are different. The candidate engine and its scratch volume were removed. The stable engine ID, start time and volume were unchanged across this experiment; the labelled container/network/volume probe inventory was empty.

1. Follow the [isolated engine safeguards](../2026-12-11-2202_SCOPE_DISPOSABLE_SERVICES_TO_MANAGED_RUSH_TEST.md) **before the first CLI invocation**. Use this branch, a unique engine and volume, no release credentials, and no global engine cleanup. Never use an existing client's source or a shared release registry.
2. From the candidate checkout run `yarn install --frozen-lockfile`, `npm run typecheck`, `npm test`, `npm run self-check:clean`, `npm run test:dagger-security-engine`, `npm run test:oci-preparation` and `bash test/scripts/run-filesystem-evidence-engine.sh`. Cap local concurrency on a PID-limited devcontainer; a resource error is not a product test result.
3. Run `node test/scripts/run-rush-consumer-engine.mjs smoke` (repeat from an ordinary non-root CLI host before promotion). This creates the synthetic mixed checkout, fingerprints it before the public calls and checks it after export. Its expected result is success **without** changing the fingerprint. Do not ignore/delete `dagger.lock`, substitute `git diff` alone (misses untracked files), or update the expected fingerprint.
4. Investigate whether the beta can keep lock resolution and storage outside the consumer tree for **both** direct callers and wrappers, without changing `--repo=.` semantics, dependency pins, source bounds or secret scope. A scratch working directory in a custom launcher alone does not establish compatibility of the documented direct call. If the requirement must change, obtain a separate contract decision and describe the migration before a release.
5. After resolving that gate, qualify a non-root runner, actual remote module/Action and the full synthetic registry round trip at one exact SHA. Require refusal cases and cleanup alongside the successful path. Keep published launcher digests, existing release documentation, the main branch and Phase 4 unchanged.
