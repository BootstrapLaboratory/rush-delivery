# Support explicitly package-only OCI images alongside managed services

Status: released and verified as [v0.11.0](https://github.com/BootstrapLaboratory/rush-delivery/releases/tag/v0.11.0).
Baseline: `v0.10.2`
(`a4be5d13305d33d671a58474a4e9c0a8a2134028`); the reporting client uses
`v0.10.0`. This was a backward-compatible minor release. No change of Dagger CLI/engine
(both **v0.21.12**), scanner, signing tools or package manager is required.

## What must work

One Rush monorepo has a managed service and a customer-distributed image.
The image is a real Rush project; the operator must be able to publish it
with Rush Delivery's normal scan, signature and attestations **without**
making it a service. Today a managed-only plan fails before Build with
`Package target metadata ".dagger/package/targets/<target>.yaml" is not
referenced by services mesh.` The global check is intentional for an
accidental orphan. Do not remove it or suggest a dummy Deploy script.

**Design to implement** (do not make later phases choose between APIs):

- Opt in on the existing Package definition with one optional top-level
  literal: `delivery: package_only`. Omission retains today's managed
  contract; reject other values, including explicit null. No second registry
  of targets, mesh flag, magic directory name or project-specific switch.
- New Dagger entrypoint: `build-and-package-oci-artifacts`. It accepts an
  explicit nonempty list of **only** declared package-only OCI targets and
  exports the normal packaged `Directory`. It never calls Deploy. Separate
  invocations select managed targets or distribution targets; no mixed
  selector in one invocation. No implicit “all”, release-tag trigger, or
  change to the CI-plan JSON, existing entrypoint arguments, Action inputs,
  launcher commands, npm release path or v2 package-manifest shape.
- Scope: a repository with an existing valid managed mesh. Do not add a
  second, mesh-free OCI repository mode in this release. Existing npm-only
  repositories still work without a mesh. Direct Dagger calls from a CI job
  are supported; a new all-in-one Action mode or public split-stage API is
  not required. “Not deployed” is stronger than “not selected by default”:
  direct managed requests for a package-only target must fail too.

| Declaration in the mixed repo                                                         | Managed-only selection                        | Explicit new Package selection        | Managed Deploy                                   |
| ------------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------- | ------------------------------------------------ |
| Existing managed target: mesh + Deploy + ordinary Package                             | Unchanged                                     | Reject                                | Unchanged                                        |
| Rush project + valid OCI Package marked `package_only`; no mesh/Deploy                | Valid repo; do not package/publish that image | Build and package only this selection | Reject, even with its genuine published manifest |
| Unmarked Package outside mesh, or orphan Deploy YAML                                  | Reject invalid repo as before                 | Reject invalid repo                   | No new route to Deploy                           |
| Marked target in mesh, with Deploy YAML, with non-OCI artifact, or not a Rush project | Reject invalid repo                           | Reject invalid repo                   | Never execute                                    |

Repository validation still checks metadata that was not selected. A **valid**
package-only declaration must not require private inputs, scanning, signing,
publication or Deploy for a managed-only operation. This is not a promise to
ignore broken YAML or to skip Rush's legitimate transitive build dependencies.

## How to execute this task

Work in phase order. Each checkbox needs test, diff or release evidence;
record the command, outcome and relevant SHA in the implementation PR.
Do not treat examples below as working commands on v0.10.2. If a red test
cannot fail for the intended reason, stop there; do not loosen validation,
skip the test or compensate by changing the client's metadata.

Each phase names a Codex model and reasoning effort. Sol can implement scoped
changes from the contract; use Astra for security boundaries, cross-stage
review and release decisions. If unavailable, keep the same gates and ask
for an equivalent reviewer. Model choice never authorizes credentials,
publishing, tagging or contacting a client. See the [Codex model guide](https://learn.chatgpt.com/docs/models).

### Phase 1 — Reproduce, freeze the baseline and docs (GPT-6.2 Sol, medium)

- [x] Read [project conventions](../../.ai/conventions.md), [architecture](../../.ai/architecture.md),
      [metadata contract](../../src/metadata/metadata-contract.ts), [current OCI contract](../../docs/oci-application-images.md),
      [public entrypoints](../../src/index.ts), [upgrade guide](../../docs/upgrade-v0.10.2.md)
      and [release procedure](../../docs/development.md). Confirm clean baseline
      without resetting other people's changes. Record the current test count
      (471 on v0.10.2), `dagger version` and a successful `dagger call ping`.
- [x] Derive a mixed fixture from the [canonical OCI example](../../examples/oci-application-image-rush-repo)
      and [matrix fixture builder](../../test/scripts/build-oci-v081-matrix-fixture.mjs).
      Give two real Rush projects distinct names, image paths and build outputs;
      include the Rush config/lockfile needed for a real build. One has mesh +
      Deploy + Package. The other has OCI Package and no mesh/Deploy entry. Do
      not change the default example's managed-only CI plan or publish anything.
- [x] Keep two controls, not just a copy of the exception string. On the old
      tag the unchanged managed fixture passes; in the mixed fixture _without_
      the marker, public `build-and-package-deploy-targets`, dry-run/provider
      off, selecting **only** the managed target fails for “not referenced by
      services mesh”. Add the opt-in positive expectation on the feature branch;
      an old parser rejecting a new key is not proof of the original defect.
- [x] **Before editing current docs**, freeze v0.10.2 docs and sidebar from its
      published Git tag. Follow [versioned docs instructions](../../docs/development.md#versioned-docusaurus-docs);
      add it to `publishedVersions`, generate in an isolated checkout if needed,
      include only the new archive/sidebar and version index. Compare them to a
      tag-derived generation. Never rewrite older snapshots or modify completed tasks.

Exit: a repeatable old-version reproduction, working control, named fixture
and verified historical snapshot; no public API changes yet.

Phase 1 local evidence:

- The detached `v0.10.2` checkout at the baseline SHA above passed 471/471
  direct non-root `npm test` with `OCI_V081_MATRIX_TEMP_ROOT` unset.
  Node was v24.15.0. `dagger call ping` returned `rush-delivery ready`;
  the handshake reported CLI and engine v0.21.12.
- [Fixture builder](../../test/scripts/build-oci-v081-matrix-fixture.mjs) modes
  `mixed-package-only-baseline` and `mixed-package-only-opt-in` extend the
  canonical example with `matrix-worker`. It has its own Rush project,
  OCI context and deterministic payload. The original managed CI plan
  and Deploy metadata are unchanged. The frozen Rush lockfile passed
  `rush install` and `rush build --to matrix-worker`; the build output was
  verified against the second project's source.
- The [baseline script](../../test/scripts/run-package-only-oci-baseline.sh),
  invoked with Bash and no arguments, passed both controls against an archive
  of the tag: a planned manifest containing only `control-plane-api`,
  then the exact orphan diagnostic and no export for the unmarked case.
  Run the same script with `opt-in` to require
  the planned behavior against the working-tree module. That assertion
  was red before Phase 2 and now passes. It requires Dagger and remains
  separate from the direct `npm test` suite.
- The [v0.10.2 archive](../../docs-versions/versioned_docs/version-v0.10.2)
  contains 47 pages; docs, sidebar and version index match a second isolated
  generation from the tag. Current source docs and older snapshots stayed
  unchanged. Docusaurus production build includes the archived upgrade
  route; direct non-root tests after the fixture change passed 472/472,
  and TypeScript passed.

### Phase 2 — Schema, parser and repository validation (GPT-6.2 Sol, high)

- [x] Update [package schema](../../schemas/package-target.schema.json),
      [TypeScript definition](../../src/model/package-target.ts) and
      [strict parser](../../src/stages/package-stage/parse-package-target.ts) together.
      Exactly one supported literal, valid only with `artifact.kind: oci_image`.
      Use a JSON Schema conditional that requires the discriminator to be
      **present** in its `if`; absent must not constrain legacy directory/archive
      targets. Preserve additional-property rejection, name restrictions and old
      parsing output for definitions without the key. Test actual YAML, Ajv and
      parser parity for omission, valid, null, typo, wrong type and wrong kind.
- [x] In [metadata validation](../../src/metadata/metadata-contract.ts), classify
      from parsed Package YAML, **not** absence of Deploy YAML. Keep the mesh
      authoritative for managed services. Require every managed target's Deploy
      and Package definitions as today; require no Deploy YAML or mesh entry for
      package-only. Reject a mesh dependency on a non-service; no exemption for
      misspelled or unmarked orphan Package or Deploy YAML.
- [x] Validate _every_ allowed Package definition, not just the current
      `deployTargets.flatMap`: Rush membership, name/filename, project files,
      artifact context/Dockerfile/ignore-file and path boundaries, scan policy,
      safe evidence name, build env and credential-projection checks where provider
      metadata is loaded. Malformed declarations must not drop out of either set.
      Retain deterministic, sanitized diagnostics and existing lazy provider/off
      behaviour. Do not make `require_deploy_metadata=false` npm paths require
      a mesh or introduce eager credential loading.
- [x] Keep public `validate-metadata-contract` result keys and old values for
      old repositories: `deploy_targets` = mesh only; `package_targets` lists both
      kinds in a valid mixed repo. Derive separate internal managed/package-only
      sets from this trusted source; do not overload CI-plan `deploy_targets`.
- [x] Registry identity is **not the target name**: under one provider it is
      prefix + `artifact.image`, tagged with the source SHA. Reject equal OCI
      image paths across different targets if **either** is package-only, even
      when the other is unselected; catch two package-only declarations too.
      Compare the validated image path, not display names. This is deliberately
      scoped: do not introduce a new rejection for two legacy managed definitions.
      Test collision refusal before any write and successful distinct images.
- [x] Extend [schema tests](../../test/metadata-schemas.test.ts),
      [parser tests](../../test/parse-package-target.test.ts) and
      [contract tests](../../test/metadata-contract.test.ts) for the table above,
      including mixed repo sorted results and legacy directory, archive, managed
      OCI and provider-off cases. Release snapshot in
      Phase 7 must match the final root schema except for its versioned ID.

Exit: valid opt-in passes full validation; invalid opt-in, collision and
accidental orphans still fail; old fixtures pass without modification.

Phase 2 local evidence (working tree on the baseline SHA, no live publication):

- `bash test/scripts/run-package-only-oci-baseline.sh opt-in` passed on
  Dagger v0.21.12 with provider off. The exported v2 manifest had one planned
  artifact, `control-plane-api`; the marked target was not packaged.
- The three legacy raw Build/Package entrypoints now check the CI plan's
  selection against the validated managed inventory. Direct Dagger calls
  with both the managed and marked target in `deploy_targets` refused the
  whole plan before Build, Package or export. A separate managed-only
  Dagger call rejected a shared `artifact.image` before any of those stages.
  Keep the broader managed workflow and Deploy assertions in Phase 4.
- The direct non-root suite passed 479/479 with the matrix temp override
  unset; typecheck and lint passed. Tests check the released v0.10.2 schema
  digest and demonstrate the published schema refuses the new marker.
  The root Package schema is the only changed schema; the new versioned
  snapshot is still Phase 7.

### Phase 3 — Explicit selector and shared Build/Package path (GPT-6.2 Astra, high)

- [x] Add a public `@func({ cache: "never" })` method in [src/index.ts](../../src/index.ts)
      returning `Directory`: required `repo: Directory`, `targetsJson: string`,
      `gitSha: string` (40 lowercase hex, also for dry-run); optional
      `sourceRepositoryUrl`, `dryRun=true`, `deployEnvFile?: File`,
      `applicationImageProvider="off"`, `scanEvidenceSocket?: Socket`.
      Follow current Dagger naming/defaults for analogous inputs and check the
      generated CLI help. No `ciPlanFile`, release flags or Deploy inputs. Retain
      existing provider semantics (named provider required for live). For this
      **new** entrypoint require a private evidence socket on live runs before
      Build; optional in dry-run. Do not tighten old standalone entrypoints.
- [x] Parse `--targets-json` as a nonempty JSON array; **no default**. Require
      distinct exact, nonblank string names. Reject unsafe/path-like, prototype
      names, managed, missing and mixed eligible/ineligible selections, atomically.
      Validate syntax, evidence-name safety and exact membership in a validated
      Set/Map **before** interpolating caller input in a path or starting a stage.
      Preserve caller order for deterministic output and ordered finalization;
      no new naming convention for legacy targets.
- [x] Extract selected-target internal helpers from [Rush Build](../../src/stages/build-stage/build-deploy-targets.ts)
      and [combined](../../src/stages/package-stage/build-and-package-deploy-targets.ts) /
      [standalone Package](../../src/stages/package-stage/package-deploy-targets.ts).
      All three currently depend on `ciPlan.deploy_targets`, including empty
      selection short circuits. Keep those legacy adapters and empty semantics;
      let new code pass typed, validated target names/definitions to shared
      Build and Package. Do not manufacture a deploy plan or publish via shell.
      Reuse Rush lifecycle, env propagation, package install rules and normal
      trusted source versus built-workspace handling.
- [x] Fix [provider activation](../../src/application-images/activation.ts):
      when a named provider is active, check protected build env for **all**
      selected Package definitions; load/check Deploy runtime credentials only for
      validated managed targets. Never catch a missing required managed Deploy
      file as if that meant package-only. Preserve coordinate, npm and toolchain
      secret-name boundaries and no-secret provider-off dry-runs.
- [x] Carry approved delivery class, selected definitions and provider inputs
      from the original source through Build. Do not reclassify from build
      output, env, manifest or project-generated files. Test a post-Build attempt
      to change selection metadata: it must not redirect publication or make the
      exported target deployable. Verify control metadata against the trusted
      input or fail closed where necessary; preserve legitimate project-generated
      files and canonical framework runtime paths. Do not advertise safe Deploy
      from an arbitrarily altered unsigned bundle.
- [x] Reuse [package execution](../../src/stages/package-stage/execute-package-plans.ts)
      and its batch barrier unchanged in meaning: all preparations pass before
      the first publish; ordered finalization; accurate partial failure status.
      No new signing toolchain, key handling, cached live publication or “pass”
      shortcut. Output existing package manifest, per-target evidence/hashes and
      credential-name capability as appropriate. Return only selected manifest
      entries. Dry-run returns planned data, **not** a signed or scanned image.

Exit: new public dry-run works from a real module call without credentials;
no separate public Build-only, Package-only-from-restored-build or composite
Action surface is necessary for this feature.

Phase 3 local evidence (working tree on the baseline SHA, CLI/engine v0.21.12):

- `dagger call build-and-package-oci-artifacts --help` showed the three
  required inputs and dry-run/provider-off defaults. The [engine regression](../../test/scripts/run-package-only-oci-explicit.sh)
  (`bash test/scripts/run-package-only-oci-explicit.sh`) ran the Rush lifecycle
  and exported the worker's compiled payload and only its planned v2 entry.
  The managed project had no compiled output. Mixed selection and live without
  a socket failed before Build. A real Build that rewrote the worker's role
  and image failed the post-Build check with no export.
- With the example's named `ghcr` provider, the same dry-run returned the
  expected worker repository and credential-name capability without credentials,
  digest or evidence. `bash test/scripts/run-package-only-oci-baseline.sh opt-in`
  still produced only the managed artifact. Passing the genuine **planned**
  worker bundle to `deploy-release` rejected the worker by mesh membership.
- Direct non-root `npm test` with the matrix temp override unset passed
  484/484; typecheck and lint passed. Tests cover selector order/atomicity,
  missing managed Deploy metadata, protected Build env, changed controls and
  unchanged batch publication semantics. Live scan, signing, attestation
  readback and Deploy rejection of a **published** bundle remain later gates.

### Phase 4 — Close managed entrypoints; regression matrix (GPT-6.2 Sol, high)

- [x] Audit [public adapters](../../src/index.ts), [Detect](../../src/stages/detect/compute-ci-plan.ts),
      [workflow selection and probe](../../src/workflow/package-selection.ts),
      [workflow](../../src/workflow/workflow.ts) and [Deploy](../../src/stages/deploy/deploy-release.ts).
      Mesh membership remains the authority for managed selection, never the
      union of all Package YAMLs or of manifest keys. Use the same validated
      managed inventory for the three raw APIs that accept a caller's CI plan
      (`build-deploy-targets`, `package-deploy-targets`,
      `build-and-package-deploy-targets`). Validate the **complete list** before
      any selected-target reads, Build, provider activation or publication.
- [x] Add executable tests for these cases; a grep of TypeScript or docs
      is not sufficient coverage:

  | Input / request                                                                                                            | Observable result                                                                                                                                                                                                                                         |
  | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | Original unmodified client-style managed repo                                                                              | Old workflow and raw Build/Package/Deploy, handoff and empty plans behave as before; no migration                                                                                                                                                         |
  | Valid mixed repo, managed-only plan                                                                                        | Managed selection and manifest only; no package-only scan, registry write, script or tag. Filesystem-only selection does not request provider secrets/evidence even if a provider is globally named                                                       |
  | PR, push, deploy-tag detection, probe, explicit managed force-selection                                                    | Marked image isn't automatically selected; forcing it as a managed target fails. Do not remove independent Rush dependency/validation or legitimate managed selection                                                                                     |
  | Hand-authored CI plan selects package-only alone or after a valid managed target                                           | **Each** raw managed API rejects whole list; no partial operation on the valid target                                                                                                                                                                     |
  | Explicit package-only call with valid targets, two targets, reversed order                                                 | Only requested artifacts; stable caller order; no service script or deploy-tag update; normal npm release not triggered                                                                                                                                   |
  | New selector absent, `[]`, invalid JSON, wrong type, empty/duplicate, unknown, path-like, reserved or mixed names; bad SHA | Reject before Build/registry. Error identifies the bad input without exposing provider values                                                                                                                                                             |
  | Direct `deploy-release --release-targets-json` with package-only target, alone or with managed, in dry-run and live        | Fail membership check before running **any** Deploy script, using a populated manifest and a genuine planned package-only handoff; no deploy-tag update. Reject mesh dependencies on the marked target. Verify a genuine **published** handoff in Phase 6 |
  | Old npm-only repo; managed directory, archive, managed OCI; explicit validate metadata                                     | Existing behaviour unaffected; npm is not used as an OCI workaround. Forbid credential projections in a marked target's build settings just as in managed OCI                                                                                             |

- [x] Keep old tests in [workflow selection](../../test/workflow-package-selection.test.ts),
      [metadata contract](../../test/metadata-contract.test.ts),
      [planning](../../test/build-deployment-plan.test.ts) and
      [manifest preflight](../../test/package-manifest-preflight.test.ts). Assert
      actual stage call counters/markers and manifest membership, not merely
      that a test threw or a build log lacked a string. Include role-conflict,
      unsafe evidence paths, build-output tampering and coordinate collision.

Exit: a valid declaration unblocks the client's original managed-only command;
it cannot be smuggled into a managed operation with a hand-written plan,
manifest or force-target input.

Phase 4 local evidence (working tree on the baseline SHA, CLI/engine v0.21.12):

- The [public Dagger matrix](../../test/scripts/run-package-only-oci-managed.mjs)
  uses disposable tag-derived workspaces, synthetic Git history and no
  registry/signing/tag credentials. Run all groups with
  `node test/scripts/run-package-only-oci-managed.mjs`, or select a group
  with `detect`, `legacy`, `managed` or `artifacts`.
- `detect`: a worker-only commit was included in PR validation but selected
  no deployment on push with an existing managed deploy tag. Without a tag,
  only the managed service was selected. A forced managed target succeeded;
  Detect, workflow and the evidence probe rejected a mixed force selection.
  The probe changed from false to true only when the managed OCI target was
  actually selected.
- `legacy`: the unchanged v0.10.2 fixture passed the old workflow, empty raw
  calls, split versus combined Build/Package manifest parity, and direct
  managed Deploy planning. No migration or source metadata changes were needed.
- `managed`: all three raw APIs refused a worker-only and a mixed CI plan.
  The explicit selector rejected invalid inputs and returned two planned
  images in either requested order; even with npm release metadata present,
  this call did not enter npm release. With `ghcr` named, the live filesystem
  workflow required neither OCI secrets nor the socket and executed the managed
  Deploy sentinel. The combined Package returned the managed artifact only.
  Direct Deploy refused the worker, alone and after the valid filesystem
  artifact, in both modes, without a Deploy stage marker or local ref change.
  These calls used genuine planned output; the published-bundle gate stays open.
- `artifacts`: the managed archive contained the actual compiled payload
  from Rush, and `release-packages` completed its dry run on a mesh-free npm
  fixture using the normal release metadata. Neither case needed OCI inputs.
- Direct non-root `npm test` with the matrix temp override unset passed
  485/485. The selection unit test counts repository and command calls:
  affected Rush projects remain visible to PR validation, but no Package
  planning starts for worker-only changes or for an invalid mixed force list.
  Existing role-conflict, collision, manifest preflight and Phase 3
  build-output mutation controls remain in effect.

### Phase 5 — Local proof before spending hosted minutes (GPT-6.2 Sol, high)

- [x] Use the mixed fixture to run the real public CLI in dry-run/provider
      off with distinct outputs for old managed and new package-only commands.
      Inspect their manifests, assert exactly the appropriate targets; check a
      refused direct Deploy produced no sentinel. Ensure a live new call with
      provider off or missing recovery socket fails before Build/publication.
- [x] Extend the [local preparation harness](../../test/scripts/run-oci-preparation.sh)
      and its test-only module to exercise selection and real preparation of the
      marked image as well as the existing managed image. Use pinned engine,
      real Rush Build, Syft, Grype and policy, no live registry, credentials
      or signature claims. Ensure newly created fixture inputs are included
      in the harness's tracked-file import. Keep bounded timeouts and safe
      failure-stage diagnostics; fail rather than skip if tools are missing.
- [x] Keep Grype's real database on the existing version-keyed cache volume.
      The pinned image uses `HOME=/`, so mounting at `/root/.cache/grype`
      left the real `/.cache/grype` outside the mount. Verify that consecutive
      scans reuse the downloaded DB without changing scanner or policy.
- [x] Extend [rejection/recovery tests](../../test/scripts/run-scan-rejection-engine.sh)
      for the new entrypoint: deterministic High/Unknown blocked by policy,
      malformed or incomplete report fails closed, original permitted rejected
      bytes delivered only to the private socket; no signing/publish on failed
      preparation. For a selected batch a failing member must prevent all
      publication; preserve existing partial-finalization reporting if a later
      publish/sign step fails. No unapproved retry of live publication.
- [x] Execute from a frozen dependency install, using project Node
      (24.15.0 in CI) and Dagger v0.21.12, reading [development setup](../../docs/development.md)
      for generated SDK prerequisites. Run `yarn install --frozen-lockfile`,
      `npm run typecheck`, **`env -u OCI_V081_MATRIX_TEMP_ROOT npm test` as a
      non-root user**, `npm run test:oci-preparation`,
      `npm run test:dagger-security-engine` and the extended rejection harness.
      Run repository-configured lint on changed files and `git diff --check`.
      Keep the existing suite plus new assertions; no “471 exactly” gate.
- [x] After committing the candidate under implementation authorization, run
      `npm run self-check:clean`: it archives **HEAD**, not unstaged code.
      Passed on the candidate and the separate qualified merge commit below.

Exit: local evidence separates actual CLI selection, a real scan,
deterministic blocked-scan recovery and no-publication checks. This is
necessary but is **not** evidence of successful signing/readback.

Phase 5 local evidence (working tree on the baseline SHA):

- The [explicit Dagger check](../../test/scripts/run-package-only-oci-explicit.sh)
  exported only the package-only image's planned manifest and compiled output.
  Direct Deploy rejected this handoff by mesh membership before a wave began.
  Live calls failed before Build with provider off or the socket absent.
  The Phase 4 mixed managed-only control is independent of this handoff.
- The frozen dependency install, typecheck and direct non-root
  `npm test` (matrix temp override unset) passed on Node 24.15.0;
  485 tests passed. `npm run test:dagger-security-engine` passed on the
  pinned Dagger version (Cosign preflight and evidence-symlink controls).
- `npm run test:oci-preparation` completed real Rush builds, SPDX validation
  with pinned Syft and Grype policy checks for **both** managed and
  package-only selections. The test-only module stops at preparation and does
  not invoke any registry or signing path. On the final one-session run,
  the package-only scan opened the same 3.78 GB database (same inode, size
  and mtime) populated by the managed scan, without another import. The cache
  is engine-local; retention across separate sessions still depends on
  engine garbage collection.
- `bash test/scripts/run-scan-rejection-engine.sh --package-only` passed
  the two-image batch, Unknown-only, malformed and partial output. The
  clean peer finished preparation, but no image entered finalization.
  Exactly one original report was received privately per case (verified
  with `cmp` and mode `0600`); no raw report identifier or fixture token
  appeared in diagnostics, and no bundle was exported. The disposable
  module replaces publication with a failure canary; no registry write
  is possible. Existing unit tests still verify ordered partial finalization.
- Repository files are still unstaged. The post-commit clean self-check
  must run on the committed candidate, not on the baseline tag.

### Phase 6 — Extend protected acceptance and consumer smoke (GPT-6.2 Astra, high)

- [x] Extend [OCI acceptance](../../.github/workflows/oci-acceptance.yml) with
      a separate mixed-repo scenario using the new **public** API and a named
      provider. Preserve the existing managed publish/sign/readback/**successful
      Deploy** case and all eight legacy matrix scenarios. No registry writes
      in ordinary PR CI, on untrusted workflows, in clients' registries or
      under client-provided coordinates. Test harness/cleanup changes locally
      before using any write token.
- [x] Use per-run, SHA-bound, project-controlled disposable registry names,
      restricted credentials, offline key handling, namespace registration
      before mutation, timeouts, inventory and unconditional trusted recovery.
      The existing [cleanup](../../test/scripts/cleanup-ghcr-acceptance.sh) and
      [verifier](../../test/scripts/verify-oci-acceptance.mjs) assume a
      `control-plane-api` target. Prefer that existing allowlisted suffix as
      the marked target in an **isolated** fixture/namespace with another managed
      project, or add an exact separate allowlisted suffix and recovery tests.
      Never replace the cleanup boundary with caller-selected repository names
      or make old successful Deploy verification optional.
- [x] Prove both directions: managed-only Package succeeds in a valid mixed
      repo and does not publish the customer image; explicit live customer
      Package publishes only the requested repository, without deploying or
      updating deploy tags. Compare before/after inventory for both actual
      image coordinates; separate new namespace from managed positive control.
- [x] Independently verify the returned immutable repository@digest; copy
      the original manifest/config/layers by digest using the existing immutable
      readback path, verify all bytes/digests, protected-value checks and
      one-byte negative control. Verify the Cosign image signature, SPDX and
      SLSA attestations bind this **same** subject, expected source commit
      and builder identity; validate raw evidence hashes and v2 handoff. Fail
      if a signature/attestation is missing, mismatched or the wrong target.
      A successful scan, package export or mutable tag alone is not proof.
- [x] Try managed Deploy with that genuine bundle/target; require the
      eligibility error and absence of script/tag side effects, **not** a
      failure due to missing files, bad credentials or connectivity. Verify
      successful cleanup/zero remaining test publications, including on failure.
      Publish only the existing safe diagnostics, statuses and sanitized
      inventory. No raw scanner reports, secrets, keys, private image data,
      signed URLs or unredacted logs in public Actions artifacts.
- [x] Extend [release smoke](../../.github/workflows/release-smoke.yml) with a
      secretless consumer call to the new **remote module** on exact candidate
      SHA/then released tag. Use the mixed fixture, assert planned manifest
      and non-deployability. Preserve all nine existing consumer checks (Action
      bounded/legacy, released launcher and private recovery included). The
      feature need not become a new Action input to be usable in GitHub CI.

Exit: new hosted jobs are testable on the intended SHA, cannot run against
arbitrary repositories, and cannot pass through an unrelated expected failure.

Phase 6 implementation and qualification boundary:

- The new `package-only-live` job uses the original repository's manual
  dispatch only. The [namespace and inventory helper](../../test/scripts/package-only-registry.mjs)
  derives both exact GHCR paths from the run ID, attempt and candidate SHA.
  Recovery reconstructs and verifies its registration record before any DELETE.
  It cannot accept an endpoint or target list. The legacy cleanup is unchanged.
- In the new namespace the expected inventory is **empty → managed only →
  managed unchanged plus customer → both unchanged after Deploy refusal →
  empty**. Both Package calls are live and one-shot. The independent verifier
  checks the returned subject against the immutable archive, compares verified
  Cosign predicates with local evidence and rejects a one-byte manifest change.
  Only counts, fixed status fields and the registry namespace can leave the job.
- Locally, run [consumer smoke](../../test/scripts/run-package-only-release-smoke.sh)
  with `bash test/scripts/run-package-only-release-smoke.sh --local` for the
  working-tree module. Without the flag the hosted job requires the expected
  checkout SHA and loads the **remote** module by that SHA or its release tag.
  [Offline controls](../../test/package-only-acceptance.test.ts) exercise simulated
  GHCR, refusal diagnostics and cleanup; they are not registry qualification.
  Local evidence on the working tree: Node 24.15.0, frozen install,
  `npm run typecheck`, **488/488** tests as an unprivileged user, including
  recovery after an interrupted simulated push and an idempotent second
  recovery. The local Dagger v0.21.12 CLI/engine exercised the planned
  handoff and precise Deploy refusal without registry credentials.
- The three registry proof items are backed by the actual Phase 8
  `package-only-live` results on both candidate and merge SHA below.

### Phase 7 — Tutorial, upgrade, schemas and release metadata (GPT-6.2 Sol, medium)

- [x] Update [API](../../docs/api.md), [entrypoints](../../docs/entrypoints.md),
      [metadata](../../docs/metadata.md), [production OCI guide](../../docs/oci-application-images.md),
      [troubleshooting](../../docs/oci-application-image-troubleshooting.md),
      [OCI tutorial](../../docs/tutorial/oci-application-images/README.md), root docs
      index and [architecture notes](../../.ai/architecture.md) where applicable.
      Link one canonical mixed-repo walkthrough from both site trees and README.
      Teach: npm `release-packages` vs managed Package vs customer OCI Package;
      what `ping` verifies; why dummy Deploy/mesh entries are wrong; intent
      versus accidental orphan; new API is not a switch for automatic Deploy.
- [x] Ship a working example or documented repeatable overlay on the
      canonical example. Provide the full tree (Rush project, Package YAML,
      managed mesh/Deploy, provider config, compiled context), commands that
      actually run in that checkout, expected filenames and sanitized results.
      Minimal **new** declaration for a Rush project named `customer-image`:

  ```yaml
  name: customer-image
  delivery: package_only
  artifact:
    kind: oci_image
    context: apps/customer-image
    dockerfile: apps/customer-image/Dockerfile
    image: customer-image
    platform: linux/amd64
    scan:
      fail_on: [high, critical]
  ```

  Include two copy/paste flows (future syntax, exercise both as tests):

  ```bash
  # In a clean consumer checkout; before release use the tested module SHA.
  : "${MODULE:?Set MODULE to the exact candidate or released module ref}"
  GIT_SHA="$(git rev-parse HEAD)"
  export MODULE GIT_SHA
  OUT="$(mktemp -d)"
  dagger -m "$MODULE" call build-and-package-oci-artifacts \
    --repo=. --targets-json='["customer-image"]' --git-sha="$GIT_SHA" \
    --dry-run=true --application-image-provider=off export --path="$OUT/planned"
  ```

  For live use, start with the [existing protected-input and recovery procedure](../../docs/upgrade-v0.10.2.md).
  Show how to install the checksummed launcher, set the source URL/true
  consumer SHA, select the provider, provide the private env file and
  pre-existing evidence root **outside** source/build/runtime mounts.
  Within the launcher's recovery scope run for example:

  ```bash
  # MODULE, GIT_SHA, SOURCE_URL, DEPLOY_ENV_FILE, PACKAGE_DIR are exported.
  rush-delivery-local --with-scan-evidence "$PWD" bash -c '
    exec dagger -m "$MODULE" call build-and-package-oci-artifacts \
      --repo=. --targets-json="[\"customer-image\"]" --git-sha="$GIT_SHA" \
      --source-repository-url="$SOURCE_URL" --dry-run=false \
      --application-image-provider=ghcr --deploy-env-file="$DEPLOY_ENV_FILE" \
      --scan-evidence-socket="$RUSH_DELIVERY_SCAN_EVIDENCE_SOCKET" \
      export --path="$PACKAGE_DIR"'
  ```

  Show original managed-only command alongside it, inspection of the v2
  manifest and private rejection recovery **without rerunning Package**.
  Separate data for customer distribution (immutable pull reference, public
  verification key, verifying image/attestations) from the internal trusted
  bundle and private reports; do not instruct clients to share the latter.

- [x] Write the upgrade guide specifically from **v0.10.0** as well as
      v0.10.2. Pin Action, remote module, launcher/checksum and editor schema
      together; explain cumulative recovery/private runner input changes,
      unchanged Dagger version, unchanged existing managed consumer configs and
      SLSA builder/build-type allowlists for old and new publications. Add explicit
      opt-in only after upgrading; give a verified dry-run before live. Rollback
      by reverting the consumer feature declaration/file, invocation and pins
      together (or removing the **whole** package-only Package file before the old
      module sees it); removing only the marker recreates the orphan. Preserve
      already published releases/images, signatures and historic allowlist entries.
- [x] Follow the [last release checklist](2026-12-11-0436_PREPARE_V0_10_2_RELEASE_METADATA.md)
      and [conventions](../../.ai/conventions.md). Freeze the approved version, add
      full immutable `schemas/<version>/` plus versioned IDs, refresh current
      pins, examples, SLSA identities and associated verifier expectations,
      website/current versions, sidebar and launcher checksum manifest. Preserve
      previous published launcher digest and previous snapshots; compute new
      checksum from actual bytes even if identical. Do not blindly replace
      history, bump unrelated dependencies or edit completed tasks.
- [x] Use clean website dependency installs (`npm ci --prefix website` and
      `npm ci --prefix website-docusaurus`), then `npm run site:check`,
      `npm run site:build` and `npm run site:docusaurus:check` (includes build).
      Extend docs/fixture contract tests; run the exact dry-run commands on
      Dagger and exercise the live command with a no-write test double before
      Phase 8's real publication. Check navigable current/archived guides and
      the versioned schema URL in both built sites. Never advertise planned
      metadata as installable on an existing tag.

Exit: a consumer can follow the guide from a clean checkout, publish by
digest and verify independently. Final release metadata is in the candidate
**before** qualification, not added to a SHA tested earlier.

Phase 7 release preparation:

- The [mixed-repository walkthrough](../../docs/tutorial/oci-application-images/09-package-only-images.md)
  uses the canonical example and frozen Rush overlay; the
  [upgrade guide](../../docs/upgrade-v0.11.0.md) covers both starting versions.
  The prepublication instructions use an exact candidate checkout/module, not
  a future download or a released v0.10.x ref for the new entrypoint.
- Docusaurus and Astro both render the new guide and exact v0.11.0 schema.
  The Docusaurus v0.10.2 archive matches tag-derived inputs; its upgrade
  route is still available. Dagger, Action inputs, lockfiles, previous
  snapshots and launcher bytes are unchanged. The candidate checksum
  matches the actual launcher bytes and does not replace previous hashes.
- A frozen install and `npm run typecheck` passed. Direct non-root `npm test`
  with the matrix temp override unset passed **490/490**. The documented YAML
  validates against the exact candidate schema. The documented live command
  runs through the actual launcher with a fake Dagger child: it receives
  the private socket and exact arguments, without sending anything to GHCR.
  The verifier's jq predicates accepted the matching test subjects and
  rejected changed subjects for both SPDX and SLSA.
- The tutorial's setup and both provider-off commands ran verbatim with only
  the documented local module substitution. Dagger v0.21.12 CLI/engine
  returned `rush-delivery ready`; both planned-manifest checks returned
  `true`, and the compiled payload matched the source. Both clean website
  builds and Trunk passed. Live GHCR and the published asset are Phase 8 gates.
- Node 24.15.0 clean site installs report existing transitive dependency audit
  findings. They do not fail the site build. Keep their review separate
  from this feature and review actionable findings before production rollout;
  no dependency or lockfile updates were made here.

### Phase 8 — Independent review, qualification and client handoff (GPT-6.2 Astra, high)

- [x] Fresh reviewer: compare the full diff and observable contracts against
      v0.10.2 and the client's v0.10.0 repro, not just the previous task commit.
      Audit the table, cross-stage selection, credential projections, evidence
      readback, rollback and supported commands. Record findings by severity;
      fix/retest blockers, cite real results for every gate. If any evidence is
      missing, leave the item open.
- [x] When release work is authorized, push to a PR; verify CI and dispatch
      `release-smoke.yml` for the PR ref with `target_ref=<SHA>`,
      `expected_commit=<SHA>`, `verify_release_asset=false`; dispatch
      `oci-acceptance.yml` on the same ref. Assert the reported head SHA,
      all legacy **and** new jobs, protected inventory/cleanup and local
      self-check from that committed HEAD. A preview Pages build is not OCI
      qualification. Don't retry a live mutation blindly if a gate fails.
- [x] On separate release-owner approval, merge with PR head pinned; fetch
      and record actual `main` SHA. If different, requalify that SHA (CI, smoke,
      protected OCI acceptance, local clean check; verify Pages). Only then
      create/push an **annotated exact version tag** that peels to it, never
      overwrite/move a tag; upload `github-action/rush-delivery-local` extracted
      from that commit with the release notes and pinned upgrade instructions.
- [x] After publication, download the actual launcher via the public release
      URL, compare both bytes and SHA-256 to the tagged file/manifest and GitHub
      asset digest. Run `release-smoke.yml --ref <tag>` with `target_ref=<tag>`,
      `expected_commit=<peeled SHA>`, `verify_release_asset=true`. Verify the
      new released-module scenario as well as the prior nine. Open the public
      tutorial, upgrade guide and exact schema URL; compare the public schema
      to the tag. A pre-tag smoke using checkout bytes cannot substitute.
- [x] Prepare the client reply **only when the above are green**: real release
      and guide URLs, supported Dagger pair, pins and checksum, exact Package
      declaration, one managed-only and one explicit image command, where to
      verify the signed image/SPDX/SLSA, non-deployability and rollback. Have
      the owner send it (or get express authorization to send). No invented
      dates, unverified version claims or private CI artifacts in the reply.
- [x] Attach the release SHA, workflow URLs, sanitized scenario/cleanup
      counts and checksum to the PR/release record. Then close/archive this task
      following [task-file rules](../../.ai/rules/TasksFiles.md) in a **subsequent**
      task-only change, so recording results cannot alter the tested release SHA.
      Adjust relative links for the new depth as part of the move, not by
      editing the archived task later.

Pre-PR review evidence:

- The independent review found no new path to managed deployment or npm
  release. It confirmed the full CI-plan membership check, credential-name
  projection boundaries and the pre-publication scan barrier. Its focused
  suite passed 39/39. The local `client-baseline` run on v0.10.0
  (`401e56315e8ad1c9eb79b1a09aa3059f3651fe45`) passed the original
  managed control and reproduced the exact orphan failure for the unrelated
  unmarked target before producing a bundle.
- Addressed compatibility findings: missing Rush cache metadata no longer
  blocks standalone explicit OCI Package or direct Deploy on its exported
  bundle. The remote smoke strips the unused file. The schema/parser and
  selector now agree on reserved names for the new role; managed names retain
  their prior contract. Grype uses locked cache access to avoid concurrent DB
  replacement.
- Tightened harness checks: inspect managed Package logs before replacing
  them, and recover GHCR packages that become visible after an initial 404. Recovery remains limited to the two derived names. Its tests
  simulate API denial, delayed visibility, and interrupted publication.
  Hosted GHCR authorization and cleanup still require real run evidence.

Final qualification:

- [PR #13](https://github.com/BootstrapLaboratory/rush-delivery/pull/13)
  head `d2e5dac365fd89d301924277a2ee60508fca6cd1` passed the clean
  self-check (490/490), [CI](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48745692590),
  [consumer smoke](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48745699214)
  (10/10) and [protected OCI acceptance](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48745750576)
  (3/3).
- Release tag `v0.11.0` peels to merge commit
  `91e60f74d2dc3c10d0838325003db1ac77121df3`. On that commit,
  the clean self-check (490/490), [CI](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48748790608),
  [Pages](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48748790509),
  [consumer smoke](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48748823165)
  (10/10) and [protected OCI acceptance](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48748828216)
  (3/3) passed. The mixed registry inventory went 1/0 → 1/1 → unchanged
  after Deploy refusal → zero after both cleanup checks. The independent
  signed image/SPDX/SLSA and readback controls passed. The legacy matrix
  passed 8/8 scenarios and confirmed absence at all 12 registered
  coordinates, in addition to the successful managed Deploy and its cleanup.
- [Post-tag smoke](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48750840311)
  passed 10/10 with the released launcher. Its public download matches
  the tagged bytes, manifest and GitHub asset digest:
  `778732b8ba411b560d1116782a71cc089e39b67fdec27e13cd87a3bdcfed70e0`.
  The public tutorial and upgrade guide open, and the published v0.11.0
  Package schema matches the tag byte for byte. The reply is for the owner
  to send, not an outbound client message.

Done means a customer can upgrade from v0.10.0, explicitly publish a
verifiable image without a managed service, and run their old managed-only
pipeline unchanged. A passing parser, provider-off dry-run or successful
registry push on its own does not meet that bar.
