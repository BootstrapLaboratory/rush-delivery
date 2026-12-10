# Restore portable OCI evidence recovery and large-report Deploy integrity

Status: **completed and released as v0.10.1**. This patch preserves the
[v0.10.0 qualification record](./2026-12-10-1247_QUALIFY_DAGGER_AND_FIX_OCI_SCAN_POLICY_AND_REGISTRY_READBACK.md)
and the [original launcher contract](./2026-08-03-1729_RUSH_DELIVERY_DEPLOYMENT_ENVIRONMENT_COMPATIBILITY.md).

## Qualification log

- Base main: `8b010a3e4da51ee40aff799ddd3a4e4a028b43ae`. The previous
  release peeled to `401e56315e8ad1c9eb79b1a09aa3059f3651fe45`. On that
  release missing Node and a long parent prevented even a harmless child from
  starting; a 129 MiB Dagger File exceeded the 134217728-byte contents limit.
- Transport decision: retain the single checksummed launcher. Use the existing
  Node receiver when available; otherwise build the embedded Go standard-library
  receiver with Dagger, the digest-pinned multiarch Go image and no module
  downloads. Never install a host compiler or run receiver builds inside the
  consumer checkout. Linux amd64 was exercised without Node; the other supported
  targets are cross-build targets, not claims of native qualification.
- The standalone Linux test retained the original synthetic bytes outside the
  checkout, preserved child exit 23 and removed its short IPC directory. The
  129 MiB Package and independent raw hashes agreed. The Deploy fixture
  accepted the unchanged report and rejected a one-byte, same-size change.
- [Implementation PR](https://github.com/BootstrapLaboratory/rush-delivery/pull/10).
  Final branch SHA: `9ea0945f4ef5d3b1413881ebdd1027cc40cd32bb`.
  [Read-only CI](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48615735933),
  [9/9 consumer smoke](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48615754976),
  [cold OCI acceptance](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48615760878).
  Verified all eight scenario diagnostics reported both a passing outcome and
  successful cleanup, including the deliberate pre- and post-publication failures.
- Candidate validation: 451/451 direct tests after frozen install as a normal
  user without the matrix override; 451/451 after regenerating the SDK and
  typechecking in Dagger's clean self-check. Both sites passed check/build;
  all ten new schema files matched root except their versioned IDs, and Trunk
  found no issues. The optional native receiver also handled an unusable host
  Node. Cross-builds completed for Linux arm/v7 and arm64 plus Darwin amd64
  and arm64; no native macOS or ARM run is implied.
- The engine exercised genuine scanner exits 0, 1 and 2, helper startup
  failure, missing/partial/oversize reports, malformed and unrecognized
  values, mixed and Unknown-only findings, and private retention failure.
  The three public Package paths retained exact original bytes; standalone
  Package consumed an actual exported Build. GitHub's trusted
  `if: failure()` consumer verified the Action output and file mode. The
  generated successful fixture was 135266319 bytes; it required no external
  registry and neither the fixture nor the raw logs were committed.
- In the multi-target success case, [one earlier trial](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48613048798)
  reached the mutation timeout; [another](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48615021791)
  failed closed at Cosign SPDX verification. Both namespaces were cleaned
  successfully. The sanitized records establish stages, not root causes.
  The final candidate passed this case in an independent namespace; no
  mutation was retried and no timeout or verification requirement was relaxed.
- Merged SHA: `4e333743b178a3bb98c77f15061a65f6f044d6b2`.
  Its Git tree is identical to the final candidate
  (`4441cd7607508daf4accd32c251430819a671436`).
- The exact merge passed [direct CI](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48618800108),
  [consumer smoke (9/9)](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48618809695)
  and a fresh local SDK/typecheck/self-check (451/451).
  [Pages build/deploy](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48618799741)
  published the [upgrade](https://bootstraplaboratory.github.io/rush-delivery/docs/upgrade-v0-10-1/),
  [production guide](https://bootstraplaboratory.github.io/rush-delivery/docs/oci-application-images/)
  and [archived v0.10.0 guide](https://bootstraplaboratory.github.io/rush-delivery/docs/v0.10.0/upgrade-v0-10-0/).
  All ten live `schemas/v0.10.1/*.json` URLs returned the exact Git bytes.
- [Cold OCI qualification on the merge](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48618817424):
  matched CLI/engine v0.21.12, first-call ping, live private registry through
  Deploy, all scanner/security/toolchain checks, and 8/8 live matrix scenarios
  with eight successful cleanup diagnostics and eight namespace recovery records.
- [Published release](https://github.com/BootstrapLaboratory/rush-delivery/releases/tag/v0.10.1):
  annotated tag object `3f115c819f39d0a44daac2fc92ef8d7db0c2ae22`,
  verified remote peeled commit `4e333743b178a3bb98c77f15061a65f6f044d6b2`.
  The downloaded 22861-byte single-file executable exactly matched the tagged
  source, the published asset digest, and the installation instructions:
  `4606a361d2d9271d5298a92ee8101bc2cda939295483db37fc7376c47a4767f0`.
- [Post-tag smoke](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48641993528):
  9/9 passed on the peeled tag with `verify_release_asset=true`, including
  the downloaded launcher without host Node, the actual composite Action's
  private failure output, and all eight pre-existing consumer combinations.

Execution recommendation (not a project dependency): if one Codex model owns
the whole patch, use **GPT-6.2 Astra**. Use **extra high** reasoning for choosing
the portable transport and checking the publication/Deploy boundary, **high**
for implementation and qualification. If budget is constrained, GPT-6.2 Sol
can handle docs and mechanical version alignment after those decisions. Model
choice does not replace the engine, consumer or release gates below.

## What is broken, and how to prove it is fixed

Review baseline: released tag `v0.10.0` peels to
`401e56315e8ad1c9eb79b1a09aa3059f3651fe45`. All 449 tests passed
non-root. The eight tag smoke jobs used dry-run/provider-off. Neither fact
proves that a minimal host can recover a live rejection or that Deploy
can verify a very large successful report.

| Priority / boundary             | v0.10.0 observation                                                                                                                                                                                                                                                                                         | Required proof on the candidate                                                                                                                                               |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1: standalone launcher         | Live provider starts a host Node listener using GNU-style `realpath` before Dagger selects targets. Reproduced: missing Node prevents the command from running.                                                                                                                                             | The downloaded launcher works with only its documented host prerequisites, and retains the original rejected report in the same invocation.                                   |
| P1: Package → live Deploy       | Package can assess and hash a valid Grype report inside a container. Deploy calls `File.contents()`, which [Dagger v0.21.12 limits to 128 MiB](https://github.com/dagger/dagger/blob/v0.21.12/engine/engineutil/ref.go). This mismatch is established from source, not a prior live large-image experiment. | Generated valid report >128 MiB, small SPDX: the Package digest passes the real Deploy preflight; a same-length byte change fails before the deploy command.                  |
| P2: private storage             | Socket pathname is derived from the durable report directory. A long valid private parent aborts before the wrapped command starts.                                                                                                                                                                         | Recovery works with a short or long protected parent, including spaces, on both first-party wrappers.                                                                         |
| P2: scanner regression coverage | Engine fixture replaces the entire `scanImage`, supplying a ready-made `{file, failed}`.                                                                                                                                                                                                                    | A real child process writes (or does not write) the report and exits nonzero. Production code observes its exit and recovers the exact file; no signing or second scan.       |
| P2: operator experience         | Clean-checkout recovery example uses the standalone Package path without a restored Build; production image inventory omits a required helper. Helper pull/start failure looks like bad scanner output.                                                                                                     | A tested clean-checkout example; complete image inventory; safe, distinguishable failure stages.                                                                              |
| QA: registry acceptance         | Readback embeds an unquoted checkout path in Dagger Shell. Two checks before Deploy bypass the configured timeout and protected output handling. Copy failures are all reported as infrastructure.                                                                                                          | Same verifier works from a checkout with spaces, cannot wait indefinitely before Deploy, and distinguishes contract failures from transport without revealing private output. |

### Hard constraints

- Preserve the single checksummed `rush-delivery-local` asset, byte-identical
  to the Action launcher, Bash 4+ host contract, existing CLI flags, Action
  inputs/outputs, Dagger return types and old successful handoffs. No edits
  under a consumer's `.dagger` are required. No new required dependency on
  host Node, Python, jq, socat, GitHub CLI, Docker, GNU-only utilities or a
  project install. This host contract is distinct from tools used inside a
  pinned Dagger container or in maintainer CI.
- Keep Dagger CLI **and** engine v0.21.12 and existing Grype, Syft, Cosign
  and Skopeo pins. Preserve optional providers, bounded/legacy local-copy and
  Git modes, exact rated `fail_on`, default Unknown block and the explicit
  Unknown exception. Any failed preparation prevents **all** selected OCI
  publications/signatures and downstream Deploy. Never retry a mutation.
- Retain exact bytes from the failing invocation only, in caller-owned
  storage. No stdout/base64 transport, public logs/artifacts, raw private
  errors, credentials, or report mounts into project code/Deploy. Retention
  failures cannot turn a rejection into success. The **64 MiB limit on
  rejected-report export** is independent of successful evidence integrity.

## Phase 0 — Baseline and two design gates

- [x] Read [architecture](../../.ai/architecture.md), [conventions](../../.ai/conventions.md),
      [development](../../docs/development.md), [local import contract](../../docs/local-copy-source-imports.md)
      and [the v0.10.0 upgrade procedure](../../docs/upgrade-v0.10.0.md). Start from
      current main; record base and peeled v0.10.0 SHAs, check for intervening
      releases before reserving v0.10.1. Use a branch and non-root scratch
      checkouts; do not delete user checkouts, shared caches or engines.
- [x] Establish red tests on v0.10.0 for the no-Node failure, long private
      path, and the large-file Deploy read. For the first two, use a harmless
      child that records whether it ran; separately demonstrate actual recovery
      on the fixed candidate. Record sanitized outcomes, not raw reports.
- [x] **Portable transport spike:** prove a caller outside the module checkout
      can run the exact public `--with-scan-evidence REPO COMMAND [ARGS...]`
      form, including an arbitrary child invoking raw Dagger, on the declared
      host toolset. Submit harmless synthetic bytes through the real socket API;
      observe a verified private file and the original child status. Test the
      released-file installation shape, not a launcher with source-tree siblings.
      Bash/POSIX tools alone do not implement a Unix HTTP listener. Evaluate a
      reproducible receiver deliverable inside the existing single-file contract
      (including supported OS/architecture and integrity), or a Dagger-assisted
      path that demonstrably retains the original result in one owning session
      **and** supports the generic socket wrapper. An in-engine socket is not
      automatically a host socket. Do not fetch unsigned helpers, expose a host
      directory to the project image or quietly fall back to losing evidence.
      Record alternatives, host coverage, release/build implications and the
      working probe. If this requires a new distribution or public contract,
      stop for a maintainer decision before adopting it.
- [x] **Digest spike:** using a real Dagger File and no registry mutation,
      demonstrate the unmodified Deploy read limit with a valid synthetic
      report just above 128 MiB; show the replacement yields the same raw SHA-256
      as an independent checksum. Generate the fixture at run time, not in Git.
      Record what was actually executed and the cost of the large engine test.

## Phase 1 — Portable first-party recovery

- [x] Implement the proven design in the [launcher](../../github-action/rush-delivery-local),
      [Action preparation](../../github-action/prepare-workflow.sh) and [Action cleanup](../../action.yml).
      Preserve automatic recovery on live workflows and explicit recovery for
      standalone Package, `RUSH_DELIVERY_EVIDENCE_ROOT`, caller-supplied sockets
      and the Action's `scan-evidence-root` / `scan-evidence-dir`. Dry-run,
      provider-off and non-workflow paths must not acquire a receiver dependency.
      A globally configured provider must not break a filesystem-only selection.
      Leave bounded source filtering, Bash argument quoting, successful stdout
      and nonzero exit semantics intact.
- [x] Separate short, per-invocation socket/IPC location from durable report
      storage. Use private directories (0700), socket and files owner-only (0600);
      validate canonical existing directories, source/runtime exclusions and
      symlink boundaries. Use portable physical directory resolution where needed.
      Enforce the pathname limit in **bytes** on the socket location, not the
      operator's storage path. Return the **report** directory to the operator.
      Keep the protocol byte-exact, size-bounded, digest-acknowledged, atomic and
      non-overwriting. Do not widen accepted paths or weaken owner checks.
- [x] Verify cleanup for success, failure, signals and partial startup:
      stop/reap the receiver, remove only invocation-owned IPC/temporaries, keep
      completed reports on rejection, remove empty report directories. Preserve
      the primary failure if cleanup/retention also fails. Cover concurrent
      invocations, concurrent targets, repeated target, missing report, invalid
      digest and unwritable destination without printing private values.
- [x] Extend [launcher](../../test/local-source-launcher.test.ts),
      [Action](../../test/github-action.test.ts) and [receiver tests](../../test/private-scan-evidence.test.ts).
      Exercise bounded and legacy, default and explicit recovery, short and long
      (>103-byte parent) paths with spaces, ordinary user and minimal host PATH.
      At least one test must exercise the live **automatic** path without an
      injected socket, not just `--emit-shell`. In a hosted Action, prove a
      trusted subsequent `if: failure()` step can read the original file from
      the output after cleanup. Keep synthetic bytes private even in CI.

## Phase 2 — Same raw-byte integrity in Package and Deploy

- [x] Factor the existing [Package checksum](../../src/application-images/package-image.ts)
      into a shared engine-side raw-file hash operation. Update [Deploy](../../src/stages/deploy/deploy-release.ts)
      and its [preflight](../../src/stages/deploy/package-manifest-preflight.ts) to
      compare canonical `sha256:<64 lowercase hex>` values. Compute SHA-256 over
      actual file bytes in bounded memory; do not use Dagger object IDs, text
      re-encoding, file size alone or host exports. Use the same rule for scan,
      SPDX and provenance. Do not add a late size cap at Deploy.
- [x] Preserve selection, source revision, manifest path checks and
      verification **before** any deploy script. Missing/unreadable file,
      hashing infrastructure failure and digest mismatch fail closed with safe
      diagnostics. Preserve `v2` handoff shape; read old v0.9.1/v0.10.0 bundles
      and the explicit `on_unknown: allow` shape. No schema behavior change.
- [x] Extend [preflight](../../test/package-manifest-preflight.test.ts) and
      [split-stage tests](../../test/split-stage-handoff.test.ts). Add an engine
      regression that uses the actual Package assessment/hash and live Deploy
      verification boundary, small SPDX/provenance and valid Grype JSON of
      at least 129 MiB (e.g. empty matches plus inert whitespace). Assert raw
      digest identity and that a harmless deploy marker is reached. Change one
      byte while retaining valid JSON and size, keep manifest unchanged, and
      assert rejection **before** the marker. Never use a real customer image
      or deploy system. Exercise the 64 MiB rejected-report limit separately.

## Phase 3 — Real scanner exits and truthful safe diagnostics

- [x] Fix the [rejection engine fixture](../../test/scripts/run-scan-rejection-engine.sh):
      replace only the scanner executable/image in its disposable module copy,
      never the body of `scanImage`, `withExec`, exit-code reading, Dagger File
      retrieval, assessment, policy, submission or batch barrier. No production
      metadata switch to inject a scanner. The test binary must write bytes to
      the same output path/flags as Grype and control its genuine process exit.
      Keep real pinned Grype in the live happy-path fixture.
- [x] Test these outcomes on the pinned engine; drive the mixed rejection
      through `package-deploy-targets`, `build-and-package-deploy-targets` and
      `workflow`. Count actual scanner executions once per target (not log lines
      echoed from the test script). Compare retained bytes/digest including the
      trailing newline; inject a synthetic private marker and assert it is absent
      from shareable output. A clean sibling cannot cross the publication barrier.

  | Process / output                                               | Required result                                                                                         |
  | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
  | Exit 0; High + Unknown or Unknown only                         | Six counters; rated block still wins; Unknown-only blocks by default and passes only on explicit allow. |
  | Exit 0; malformed JSON/unrecognized severity                   | Output-validation failure, no partial counters, available original retained.                            |
  | Execution failure; truncated file / no file                    | Execution failure; no complete counts; retained bytes / `no-report` respectively.                       |
  | Valid rejected file; receiver write/ack fails                  | Nonzero; original policy reason remains; `retention-failed`; no success manifest.                       |
  | Assessment helper cannot start/pull vs parser rejects document | Distinct allowlisted infrastructure vs invalid-report diagnostics; neither may pass.                    |

- [x] Characterize the optional Grype `fail-on-severity` configuration against
      the [pinned scanner](https://github.com/anchore/grype/blob/v0.116.1/cmd/grype/cli/commands/root.go).
      Do not disable a customer's threshold. Test a documented threshold exit
      with a complete mixed report vs an actual execution/write failure. Report
      safe counters only when a complete assessment is established. **No nonzero
      scanner exit may authorize publish**, even if the bytes look valid.
      Document the distinction or ambiguity; do not guess completeness merely
      from the presence of a file. Keep suppression/`matches` semantics intact.
- [x] Update the failed-write fixture to target the **actual report store**;
      it currently derives that path from the socket. Keep genuine partial,
      missing, malformed, oversized and failing-destination cases. Ensure
      infrastructure classification does not pass registry/helper stderr to users.

## Phase 4 — Reliable registry readback harness

- [x] Repair [one-image acceptance](../../test/scripts/run-oci-acceptance.sh) and
      the [copy helper](../../test/scripts/copy-acceptance-image.sh). Handle checkout
      and temp paths with spaces as literal paths **inside Dagger Shell**, not
      just the outer Bash process. Cover helper import, secret/config path and
      archive export. Prefer typed arguments or established safe quoting; never
      evaluate an operator path as shell source.
- [x] Both pre-Deploy local verifier invocations must use the existing bounded
      execution and protected-capture handling (as the post-Deploy check does).
      Fail before Deploy on timeout, mismatch or sensitive sentinel. Distinguish
      bounded transport retries from permanent readback format/size/integrity
      errors; keep ambiguous failures explicit rather than calling every failure
      a network problem. No raw Skopeo, Cosign or verifier logs in public output.
- [x] Extend the [harness tests](../../test/oci-acceptance-harness.test.ts) with a
      checkout containing spaces, timeout and permanent failure before Deploy;
      assert no Deploy/mutation retry and verified cleanup or explicit unresolved
      namespace. Preserve exact signed subject, manifest/config/layers (sizes and
      SHA-256), protected-value inspection of published bytes, independent signature
      and SPDX/SLSA checks, and existing one-byte tamper controls. Never substitute
      an imported/re-exported image or mutable tag for the registry read by digest.

## Phase 5 — Publishable documentation and version alignment

- [x] **Before editing current public docs**, freeze v0.10.0 from its tag:
      add it to [publishedVersions](../../website-docusaurus/scripts/sync-versioned-docs.mjs),
      install site dependencies and run `npm --prefix website-docusaurus run sync-versioned-docs`.
      Verify the generated v0.10.0 content/sidebar against that release and older
      snapshots unchanged; isolate the freeze from edits to root docs.
- [x] Supply two runnable recovery examples in the [upgrade procedure](../../docs/upgrade-v0.10.0.md)
      or its v0.10.1 successor and the [production tutorial](../../docs/tutorial/oci-application-images/04-publish-and-inspect.md).
      (1) From the [clean sample](../../examples/oci-application-image-rush-repo),
      after provider/secret setup: `build-and-package-deploy-targets`, actual
      `ci/oci-plan.json`, provider `ghcr`, exact SHA and the original invocation's
      recovery socket. (2) Standalone `package-deploy-targets` **only** on an
      exported/restored trusted Build directory, using its plan. Explain private
      destination, sizes, lifetime, nonzero status, safe sharing and retrieval
      before runner teardown. Exercise the documented commands in a disposable
      rejection fixture, including the Action output; do not induce a production
      rejection or instruct operators to rerun to recover the original.
- [x] Update [production guide](../../docs/oci-application-images.md),
      [troubleshooting](../../docs/oci-application-image-troubleshooting.md),
      [Action](../../docs/github-actions.md), launcher and API reference. Include
      the actual digest-pinned in-engine assessment/hash helper and registry/mirror
      prerequisites, separate from host prerequisites. Explain helper-availability,
      scanner execution, invalid output, policy rejection, retention and integrity
      failures with operator actions. Include `on_unknown` in the field reference.
- [x] Follow the [development release flow](../../docs/development.md): update
      both docs trees, current site labels/landing pages, README, active examples,
      provenance builder/build-type and matching verifier/tests, release-smoke
      default, and version-contract tests. Provide versioned v0.10.1 schema URLs
      by copying current root schemas, changing only versioned `$id`s. Verify
      no schema semantics, old schemas or historical docs were rewritten. The
      root module package has no npm release version to bump.

## Phase 6 — Qualification, release and evidence

- [x] On the committed candidate, run `yarn install --frozen-lockfile` and
      direct `env -u OCI_V081_MATRIX_TEMP_ROOT npm test` as a normal user.
      Run `dagger call self-check` for the working baseline and
      `npm run self-check:clean` for the candidate (it archives **HEAD**, regenerates
      the SDK, typechecks and tests). Check changed shell scripts, repository
      lint/Trunk and `git diff --check`. Do not count results on a stale commit.
- [x] Run `npm ci --prefix website`, `npm ci --prefix website-docusaurus`,
      `npm --prefix website-docusaurus run sync-versioned-inputs`, and all four:
      `npm run site:check`, `npm run site:build`, `npm run site:docusaurus:check`,
      `npm run site:docusaurus:build`. Check internal links, rendered examples,
      version selector, tutorial and exact schema URLs.
- [x] Retain read-only normal PR CI. Add maintained deterministic wrapper
      and engine gates for Phases 1–3; exercise the actual Action and installed
      single-file launcher with live semantics using disposable fixtures. Keep
      all eight original dry-run smoke combinations. Prove the **downloaded**
      launcher runs the new recovery path after release too. Avoid putting
      registry-write credentials in untrusted PRs or publishing private reports.
- [x] Use [OCI acceptance](../../.github/workflows/oci-acceptance.yml) on an
      authorized, project-owned private registry: `gh workflow run oci-acceptance.yml --ref <branch>`.
      It has no target-SHA input: verify the actual run `headSha`. Require cold
      v0.21.12 CLI/engine handshake with `ping` first, full one-image through
      Deploy, all eight live matrix scenarios, security / provider-toolchain
      gates, updated engine tests, and verified cleanup. Missing credentials,
      unverified cleanup or ambiguous mutation is a gate failure, not a waiver.
- [x] Dispatch [consumer smoke](../../.github/workflows/release-smoke.yml) with
      `--ref <branch> -f target_ref=<sha> -f expected_commit=<sha> -f verify_release_asset=false`.
      Record green PR CI, smoke and live results. After normal PR review/merge,
      repeat the release gates for the **exact merged SHA** (main ref, verified
      head). Confirm candidate changes, launcher hash and what the tests exercised.
- [x] Only when authorized and green: create a **new annotated** v0.10.1
      tag on that merged SHA, verify the remote peeled commit, publish upgrade
      notes and attach the executable as `rush-delivery-local` with its raw
      SHA-256. Download and compare the asset with the tagged file. Re-run smoke
      with `--ref v0.10.1 -f target_ref=v0.10.1 -f expected_commit=<sha> -f verify_release_asset=true`
      including the new installed-launcher proof. Verify Pages, archived v0.10.0
      guide, new guide and each hosted v0.10.1 schema. Never move a published tag.
- [x] Before moving this record to `tasks/completed/`, append base/candidate/
      merge/tag SHAs, real test counts and run links, minimal-host and long-path
      outcomes, large-file and tamper results, scanner exit coverage, cleanup
      evidence, published URLs and launcher checksum. Use safe summaries only.
      Check all gates, fix links for the archived location, then archive through
      the normal review flow. A merely written test or green historical run is
      not evidence that the new candidate passed.
