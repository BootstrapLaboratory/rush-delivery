# Run project-owned Rush commands as an explicitly unprivileged user

Status: **Completed — v0.12.0 released and verified.**
Baseline: Rush Delivery `v0.11.0`
(`91e60f74d2dc3c10d0838325003db1ac77121df3`), Dagger CLI/engine
`v0.21.12`. Released version: **v0.12.0**.

## Outcome and boundaries

The client reports that package-only selection now works. Their explicit
provider-off dry run reaches the project's pytest suite, which observes a
root-owned temporary directory; the application rejects UID/GID zero. The
client reports 192 passing tests outside the pipeline under UID 1001. These
are observations, not our acceptance tests. The final image's
`USER 65532:65532` controls a different process. Do not request private
source, credentials, endpoints, or raw logs; do not ask them to weaken the test.

Ship one repository-level opt-in that separates **framework tool installation**
from **execution of project code**. The first can require root. The second,
including the repository's Rush wrapper, dependency installation and hooks,
must start with the declared nonzero UID and primary GID, a writable checkout,
home and ordinary tool caches. The identity belongs to the project’s Rush
execution environment, not to an OCI target or a particular language.

### Public contract to implement

Extend the existing `.dagger/toolchains/rush.yaml` union; no extra file,
Action input, CLI flag or per-project switch. This is **proposed** syntax; it
must fail on v0.11.0. Use the existing documented, pinned Debian/Node base:

```yaml
version: rush-delivery-rush-toolchain/v2
base_image: node:24-bookworm-slim@sha256:65932751ed4073ed02f5c04e494e4b2572a891b7dbea0568a863dc80341bf848
platform: linux/amd64
downloads: []
run_as:
  uid: 1001
  gid: 1001
```

| Declaration | Execution | Compatibility requirement |
| --- | --- | --- |
| No toolchain file | Existing default | No consumer edits or extra user setup; image and cache references remain unchanged |
| Existing v1 file | Existing configured toolchain | Same validation (including 1–16 downloads), tool installation, hashes and cache coordinates |
| v2 file | Required `run_as: {uid, gid}`; 0–16 downloads | Same pinned-base/platform/download protections; zero downloads must work without fetching a placeholder tool |
| Invalid/unsupported configuration | Fail before running project code | Never retry the command as root or silently ignore the policy |

- Keep all five v2 top-level fields required; reject extra keys on every
  record. UID/GID are numeric integers in **1..2147483647**; no implicit
  defaults, coercion from strings, host-ID lookup, usernames, shell snippets,
  arbitrary home paths, supplementary-group or sudo settings. Numeric IDs
  need not match one another or the deployed image. An incompatible account
  or directory on a particular base is a preflight error, not a parser error.
- This is **not** a new general-purpose container builder or a sandbox for
  hostile projects. Trust requirements for base images, downloads, repository
  commands, publish credentials and external providers remain. Do not change
  Dagger privileges, host permissions, scanner policy, package-only selection,
  manifest shape, deployed container identities or npm publishing policy.
- In existing operations without a Rush subprocess, do not add one just to
  configure a user. The explicit package-only call still runs Build with
  provider off and dry-run true; standalone OCI-only Package does not
  install Rush. Do not claim dry runs prove registry access.

### Execution discipline

Follow the [project rules](../../AGENTS.md), [architecture](../../.ai/architecture.md),
[conventions](../../.ai/conventions.md) and [documentation/release procedure](../../docs/development.md).
Check an item only against a diff, a test with assertions, or a recorded
release result. Record the command, SHA, expected/observed result and any
remaining gap. Exercise the real pinned engine before spending hosted minutes.
Keep unit, engine, protected-provider, and released-consumer evidence distinct.
The model listed for each phase is a recommendation, not permission to publish,
merge, use credentials or contact anyone.

## Phase 1 — Reproduce the boundary and freeze the baseline

**Model: GPT-6.2 Sol, high reasoning.** Deliverable: a public red/green
control, a before/after matrix and an untouched release baseline.

- [x] Start from current upstream main on a feature branch; record the peeled
  baseline tag, `dagger version`, engine handshake, `dagger call ping` and
  baseline test results. Keep unrelated docs/task PRs separate.
- [x] Use the [canonical Rush example](../../examples/oci-application-image-rush-repo)
  and the mixed overlay used by the [package-only smoke](../../test/scripts/run-package-only-release-smoke.sh).
  Add a synthetic project-owned probe (no client code). With the old module,
  no v2 file, provider off and dry-run true, demonstrate (a) the managed
  control returns the sole requested planned artifact; (b) the explicit
  worker invocation reaches the probe and fails **because of actual zero
  process identity**, not a missing tool, metadata error or network failure.
  Run the same probe under a known nonzero pair as a positive control.
  Separately demonstrate that the old schema/parser rejects v2.
- [x] Trace every entrypoint using the shared container, including Detect
  before install and the mutable Build-to-Package handoff (Phase 4). Save
  legacy toolchain spec/hash and install-cache reference test vectors.
  Record which flows actually restore an install cache; the explicit OCI
  entrypoint deliberately does not.
- [x] Before editing current release-line docs, freeze v0.11.0 docs and
  sidebar from **the v0.11.0 tag**, following the [versioned docs procedure](../../docs/development.md#versioned-docusaurus-docs).
  Verify against an isolated generation from the tag; do not accidentally
  backfill later main-only editorial changes into the historical snapshot.

### Phase 1 evidence

- Upstream main and peeled tag matched
  `91e60f74d2dc3c10d0838325003db1ac77121df3`. On that baseline,
  `npm run typecheck` and `env -u OCI_V081_MATRIX_TEMP_ROOT npm test`
  passed (490/490). `dagger version` and the connection handshake both
  reported CLI and engine `v0.21.12`; `dagger call ping` returned
  `rush-delivery ready`.
- `bash test/scripts/run-rush-identity-v011-baseline.sh` used an exported
  copy of the exact old tag and a synthetic mixed consumer
  (`c622fd35fdf65eb77a41ecbc4e00c3e1bc043ffa` on this run). The managed
  call exported exactly the planned `control-plane-api` OCI artifact in a
  v2 manifest, without live image fields. The explicit worker call failed
  in its own test command with
  `RD_RUSH_IDENTITY_DENIED euid=0 egid=0 temp_uid=0 temp_gid=0`;
  it exported no artifact. The same probe on the same Dagger engine with
  a separately selected `1001:1001` returned
  `RD_RUSH_IDENTITY_OK euid=1001 egid=1001 temp_uid=1001 temp_gid=1001`.
  This positive control validates the probe, not support in the old module.
- The shipped schema accepts the existing v1 fixture and rejects the proposed
  v2 example (`additionalProperties`, `const`, `minItems`); the unchanged
  parser reports `unsupported field: run_as`.
- Generated the [49-page archive](../../docs-versions/versioned_docs/version-v0.11.0)
  and [sidebar](../../docs-versions/versioned_sidebars/version-v0.11.0-sidebars.json)
  using the Docusaurus sync command in two isolated checkouts of the tag. Both
  results match byte for byte. Copied only the new release snapshot, not
  unrelated regeneration differences in older archives. Leave v0.11.0 as
  current and keep the new snapshot out of the active version index until
  Phase 7 advances the current version; otherwise both would claim v0.11.0.
  `npm run site:docusaurus:check` passed with the baseline still current.
- Pinned the two legacy Rush bootstrap coordinates in
  [rush-toolchain tests](../../test/rush-toolchain.test.ts), using the two actual
  bootstrap commands from the container: no file =
  `sha256-e48e6b882e3f3d14`; existing v1 fixture =
  `sha256-db55438df10a3f75`. Both use
  `ghcr.io/owner/repo/rush-delivery-toolchains/rush-workflow` in the
  synthetic registry plan. The legacy install-cache fixture resolves to
  `ghcr.io/owner/repo/rush-delivery-caches/rush-install:v1`; the
  [existing cache test](../../test/rush-cache.test.ts) already locks that
  coordinate shape. Focused tooling/cache/docs tests passed (40/40).

| Released path | First repo execution / current install-cache behavior | Required change with opt-in |
| --- | --- | --- |
| Detect, automatic Validate, workflow and the active evidence planning probe | Git then the repo Rush wrapper/affected-project list before install; probe and standalone Detect do not restore an install cache | Identity must already be in effect when the wrapper starts |
| Build, managed combined call, explicit OCI combined call | Plain Rush install, then selected lifecycle; no install-cache provider | Same selection, actual non-root install/hooks and lifecycle |
| Standalone Package / combined filesystem archive | Archive branch installs Rush from its input; combined call supplies a post-Build directory. Directory-only and OCI-only packaging do not install Rush here | No reread of changed execution policy from the post-Build directory in a combined call |
| Validate, composed Build/Package workflow, standalone npm release | Shared install-cache helper when installation is needed; provider off does not restore; GitHub restores on a hit | Apply identity before restore/install and keep writable files on hits |
| Composed npm release | Reuses the workflow container rather than performing a separate cache restore | Keep identity through release steps and Git/askpass |

## Phase 2 — Schema, parser and validated execution policy

**Model: GPT-6.2 Sol, high reasoning.** Deliverable: one validated policy
and executable agreement between the schema and all consuming paths.

- [x] Extend the [root schema](../../schemas/rush-toolchain.schema.json),
  [types](../../src/model/rush-toolchain.ts), [parser](../../src/rush-toolchain/parse.ts),
  [loader](../../src/rush-toolchain/load.ts) and [repository validation](../../src/metadata/metadata-contract.ts).
  Discriminate v1/v2 by literal version. Share download validation; do not
  broaden v1 or require non-root configuration for repositories without it.
  Keep the released [v0.11.0 schema](../../schemas/v0.11.0/rush-toolchain.schema.json) immutable.
- [x] Add matching parser/JSON Schema/metadata test vectors: absent file;
  unchanged v1; v1 plus run_as; v2 with zero, one and 16 valid downloads;
  more than 16, malformed checksum/duplicate destination, wrong platform
  or unpinned base; missing/null/unknown keys; zero, negative, fractional,
  oversized, boolean, string IDs; unequal IDs and `65532:65532`.
  Test both ends of the numeric range. Do not silently drop malformed policy.
- [x] Keep the validated identity distinct from the *bootstrap image* spec.
  Define one internal policy value for “legacy” or “non-root with these two
  IDs”. Thread it from authoritative input, not ambient env or a mutable
  output file. Prove metadata validation and runtime setup agree on inputs.
  For this phase, the common Rush container setup rejects a valid opt-in
  before resolving the image or running project code. Phase 3 replaces this
  guard with actual non-root setup; Phase 4 carries the resolved policy
  across the post-Build handoff.

### Phase 2 evidence

- [The v2 fixture](../../test/fixtures/rush-toolchain-run-as.yaml) accepts an
  empty download list and distinct IDs. [Contract tests](../../test/metadata-contract.test.ts)
  cover absence and legacy v1, valid v2 bounds, malformed fields, and the
  shared reader used by validation and runtime. Repeated download
  destinations are rejected by the parser/repository validator: JSON Schema
  checks record shape and cannot require uniqueness of a selected field
  across objects.
- A bootstrap image spec is unchanged when only execution identity changes.
  The legacy cache-coordinate tests still pass. The entire published
  v0.11.0 schema snapshot is now pinned by its digest instead of being
  compared for equality to the evolving root Rush toolchain schema.
- `npm run typecheck` passed. Direct `npm test` with
  `OCI_V081_MATRIX_TEMP_ROOT` unset passed 493/493; the focused schema,
  metadata and toolchain rerun including the last bootstrap-separation
  assertion passed 44/44.
- On the real Dagger v0.21.12 CLI/engine pair, installed the v2 fixture at
  `.dagger/toolchains/rush.yaml` in a temporary copy of the canonical
  consumer. `dagger call validate-metadata-contract --repo=<fixture>`
  accepted it; `dagger call detect --repo=<fixture>` refused it with
  `Rush toolchain run_as execution is not available in this build.`
  This verifies the temporary guard, not non-root execution.

## Phase 3 — Prepare the toolchain and a writable non-root workspace

**Model: GPT-6.2 Astra, high reasoning.** Deliverable: a shared Dagger
execution boundary with a real-engine proof before broad integration.

- [x] Separate trusted image bootstrap from project execution in
  [Rush container preparation](../../src/rush/container.ts),
  [configured bootstrap](../../src/rush-toolchain/build.ts) and
  [image resolution](../../src/toolchain-images/resolve.ts).
  Install system prerequisites with the existing validated tooling on a
  supported base, then prepare the identity after resolving the clean image
  (including provider hits). No project checkout, repo shell startup file,
  repo command or downloaded project executable runs with elevated permissions
  during identity setup. Keep bootstrap tooling and system directories
  non-writable by the execution user. Fail clearly on unsupported bases.
- [x] Establish a resolvable OS account and primary group, not just `USER`
  or `HOME` env. Reuse an existing compatible non-root account only if its
  UID/GID, home and privileges satisfy the contract. For a fresh identity,
  create a dedicated account with a private home outside the checkout.
  Validate name/ID/home collisions and conflicting primary groups; never
  repurpose an unrelated account/home or grant group 0/sudo. Test both a
  fresh pair and the supported base’s existing compatible Node user. Account
  setup must not leave a login-history file proportional to a high numeric UID.
- [x] Prepare the Dagger-owned checkout (including usable `.git`) and home
  using the pinned SDK’s ownership/mode primitives; switch the process
  identity **before the first repository-controlled command**. Make normal
  workspace outputs, Rush/pnpm temp and cache paths, home caches and standard
  temp-file creation writable. Respect permissions of installed tools; do not
  recursively chmod the world, follow checkout symlinks into privileged paths,
  chown a host mount or use global Git `safe.directory=*`.
- [x] Check that the selected user's home agrees with passwd, Node's
  `os.homedir()` and `HOME` in real direct and `bash -lc` commands. Account
  for login-shell startup on the supported base. For opt-in, reject
  conflicting framework-projected `HOME` values before that subprocess
  runs (including validation steps in the Rush container); allow an identical
  value. Do not reinterpret other stages’ env policies, and do not claim to
  prevent a project script from deliberately changing its own environment.
- [x] Check the actual effective UID/GID and groups. Prove the process can
  create, rename and delete files in the checkout/home, can look up its OS
  account and cannot write a framework-owned system file. Verify there are
  no extra privileged group memberships. Unsafe collisions, setup
  failures or unwritable required paths stop execution; log the stage and a
  safe reason, not the environment, file contents or credentials.

### Phase 3 evidence

- The [workspace setup](../../src/rush-toolchain/workspace.ts) runs only after
  resolving the bootstrap image. Its account setup uses Debian system paths
  and a clean environment before copying the checkout. The configured user
  owns the Dagger copy; neither the host checkout nor a shared bootstrap
  image is modified. Legacy execution does not enter the new setup path.
- Locally on Dagger v0.21.12, run
  `node test/scripts/run-rush-workspace-engine.mjs <mode>` with each of
  `fresh`, `existing`, `collision`, `home-conflict`, and
  `validation-home-conflict`. All five controls passed. The first two use
  a synthetic Rush wrapper inside the public Build entrypoint to observe
  install, build, lint, test and verify. They proved the real identity,
  Git access, temporary and cache file ownership, lack of system-file write
  access, and direct/login-shell home for 1001:1002 and the existing node
  account (1000:1000). The negative controls require an exact reason and
  no exported build. No client tests, credentials or registry writes.
- Separately, a copy of the canonical v0.11.0 consumer, with its real
  unmodified Rush wrapper and only the v2 identity fixture added, completed
  `build-deploy-targets --dry-run=true` as 1001:1002 and returned the expected
  `apps/control-plane-api/dist/payload.txt`. TypeScript and the direct
  suite passed (494/494). No release tag or hosted qualification was run.
- Guardrails for the intermediate candidate: the combined archive Package
  path takes toolchain metadata from the original source; an opted-in
  project cannot consume/publish a legacy GitHub Rush install cache.
  Remove the temporary cache refusal only with Phase 5's isolated coordinates
  and cold/warm proofs. This is not qualification of all Phase 4 entrypoints.

## Phase 4 — Apply the policy consistently across entrypoints

**Model: GPT-6.2 Astra, high reasoning.** Deliverable: audited call-site
matrix with behavioral coverage for each distinct execution path.

| Paths to exercise | Assertion |
| --- | --- |
| Standalone Detect, automatic Validate and workflow planning | With a real base commit, exercise [the repo wrapper used by Rush list](../../src/stages/detect/compute-ci-plan.ts) **before install**; Git ownership works. Include the active planning branch of [workflow-needs-scan-evidence](../../src/workflow/workflow.ts), as well as its provider-off early return. A forced-target plan alone cannot prove this. |
| Explicit and automatic Validate | Install/hooks, selected Rush commands, release-readiness and repo-owned validation steps/foreground processes inherit the same identity; separately configured backing service images keep theirs. |
| Build, managed build-and-package, explicit package-only build-and-package | Install, selected project and its real Rush dependencies, then `build → lint → test → verify` under the requested IDs. No stage skip, change of selection, or implicit deploy. |
| Standalone Package and composed workflow | `rush_deploy_archive` runs the repo’s Rush wrapper and produces a usable archive. Directory-only/OCI-only Package does not start a new Rush install; mixed plans retain the correct identity wherever project commands execute. |
| Standalone npm release and npm in workflow | Mesh-free npm repo still works. All-project lifecycle, readiness/versioning/publishing commands operate as the project user. Verify Git local writes, branch setup, and executable private askpass using disposable fixtures and a controlled local/fake endpoint; no production publication. |
| Boundaries outside Rush | No change of identity in the Deploy executor, OCI Dockerfile/runtime, scanners/signers, validation backing services, CI host or Dagger engine. Existing permissions and secret/file/socket projections remain intact. |

- [x] Audit [workflow](../../src/workflow/build-package-runner.ts),
  [validation](../../src/stages/validate/validate.ts),
  [Build](../../src/stages/build-stage/build-deploy-targets.ts),
  [Package](../../src/stages/package-stage/package-deploy-targets.ts), and
  [npm release](../../src/stages/release/release-packages.ts). Cover actual
  branches in the table; document deliberate exclusions. Do not fix each
  caller with its own `su` wrapper.
- [x] Fix ownership/modes of framework-injected files where needed: CI plan,
  runtime directories, Git metadata and askpass. Preserve which identities
  may read or execute them. Verify helpers run in the live-path shape with a
  synthetic secret, not just that release dry-run prints a plan; no secret
  in output, exported checkout, home cache archive or published toolchain.
- [x] For combined operations resolve execution policy/toolchain from original
  source, **not** from the post-Build directory. A project may write build
  outputs but must not be able to delete/replace its toolchain file (including
  via an alias) and make the subsequent archive Package reinstall as root.
  Test this handoff with a synthetic mutated file: refuse the handoff or
  use the original validated policy, and prove no second root invocation.
  A standalone call accepts its *supplied* input; do not claim continuity
  across independent calls without an authoritative input.

### Phase 4 evidence and scope

- [Entrypoint matrix](../../test/scripts/run-rush-entrypoints.mjs):
  `node test/scripts/run-rush-entrypoints.mjs`. The instrumented consumer
  wrapper checks effective IDs and Git ownership **inside** Dagger. Detect
  and automatic Validate use a real PR base; workflow planning uses a deploy
  tag. Explicit Validate also runs release readiness and both foreground and
  command steps. A separate service reports its own IDs, and a disposable
  filesystem Deploy checks its own image user and reads the archive payload.
  Directory/OCI-only Package must not call Rush; an archive must be readable
  with stock tar. The combined archive control replaces the toolchain with
  a symlink to valid v1 during Verify, then checks the second install and
  archive wrapper still run as 1001:1002.
- [Real Rush dependency graph](../../test/scripts/run-rush-entrypoint-builds.mjs):
  `node test/scripts/run-rush-entrypoint-builds.mjs`. Standalone Build,
  managed Build+Package and explicit OCI Build+Package use the canonical
  Rush wrapper, a frozen three-project lockfile and ordinary project scripts.
  Rush pre/post-install hooks record their identity. Both the selected
  project and its shared Rush dependency must record
  build, lint, test and verify in order; the unselected sibling must not.
- [Private Git and npm release control](../../test/scripts/run-rush-entrypoint-release.mjs):
  `dagger run node test/scripts/run-rush-entrypoint-release.mjs`. Both release
  paths acquire a mesh-free repository from a disposable authenticated Git
  service. They exercise Git author/upstream configuration, fetch, the 0500
  askpass mount and the live Rush publish arguments. The consumer wrapper
  inspects those arguments and credentials without publishing. Neither token
  is passed to the build lifecycle; the wrapper checks checkout, Git metadata
  and home for either token and the harness checks framework logs and results.
- Local results: working tree on baseline `91e60f74d2dc` (not a release
  SHA), TypeScript passed; direct `npm test` with
  `OCI_V081_MATRIX_TEMP_ROOT` unset passed 494/494. Engine controls used
  a separate pair of synthetic base/head commits per disposable checkout.
- Scope: run locally with Dagger CLI/engine v0.21.12, toolchain and install
  providers off. The change is confined to the Rush workspace and release
  subprocesses. No OCI Dockerfile, scanner/signer, Dagger engine, host or
  Deploy credential projection was changed. No remote publication, cache
  pull/push, hosted CI or customer repository was needed here. Provider-backed
  cache isolation and archive inspection remain Phase 5, not a Phase 4 claim.

## Phase 5 — Toolchain reuse and install-cache correctness

**Model: GPT-6.2 Astra, high reasoning.** Deliverable: cold, warm and
rollback evidence for the two different caches.

- [x] The [toolchain image key](../../src/toolchain-images/spec.ts) describes
  bootstrap bytes, not the later user/checkout. Preserve legacy v1/v2
  internal spec hashes and deploy-executor references. Identical bootstrap
  inputs may reuse the same pristine image across execution identities;
  prove user setup is applied after both build and pull and is never baked
  into a shared image with source, HOME, tokens or generated files.
- [x] The [Rush install-cache key](../../src/rush-cache/spec.ts) uses the
  project’s `cache.version` tag. Keep the existing legacy image name/tag
  exactly; isolate opt-in caches via a distinct deterministic **image name**,
  e.g. `rush-install-nonroot-v1-<uid>-<gid>`, under the same approved
  repository/namespace and unchanged version tag. No root-cache fallback,
  promotion across IDs or truncation/collision of long valid tags. Document
  the expected first miss, additional registry coordinates/permissions and
  cleanup limited to coordinates this test owns.
- [x] Audit [archive/restore](../../src/rush-cache/resolve-plan.ts) and
  [cache resolution](../../src/rush-cache/resolve.ts). Archives have canonical
  numeric owner/group 0. Restore under the selected user without adopting
  root ownership; preserve allowed path scope, executable bits and usable
  pnpm links. Input archive and newly produced archive need distinct safe
  locations: a warm lazy hit must not truncate an injected root-owned input.
  Cache only declared install paths, not the execution home or auth files.
- [x] Exercise provider off, miss→publish→genuine hit→republish under
  `lazy`, and `pull-or-build` on hit/miss with no publication. Use independent
  runs and a sentinel to prove a real restore; edit restored files and
  perform a second install. Test legacy → opt-in → different IDs → legacy
  against the same project cache version. Keep auth failure distinct from
  cache miss. Separate local archive proofs from actual provider pull/push.
  The existing [toolchain-provider test](../../test/scripts/run-rush-toolchain-provider-engine.sh)
  sets the Rush cache provider off and is **not** proof of an install-cache hit.

### Phase 5 evidence and scope

- Working tree on `91e60f74d2dc`, Dagger CLI/engine v0.21.12.
  [Cache coordinates and permissions](../../docs/providers.md#rush-cache-providers)
  distinguish the shared bootstrap from the per-identity install image.
  Unit controls preserve legacy references and the entire 128-character tag.
- [Archive control](../../test/scripts/run-rush-cache-archive.mjs):
  `dagger run node test/scripts/run-rush-cache-archive.mjs` passed. A
  narrowed declaration restored only its named member. A path through an
  aliased parent was rejected both on creation and on restore.
- [Real registry matrix](../../test/scripts/run-rush-cache-registry.mjs):
  start the default Docker-backed engine with `dagger call ping`; then run
  `node test/scripts/run-rush-cache-registry.mjs` with Node 24, Docker CLI
  and Perl with bcrypt-capable `crypt`. The harness creates a disposable
  authenticated registry on the engine's loopback, uses fresh client sessions
  against one unique namespace, then removes only its own container, anonymous
  storage and temporary files. No GitHub token or hosted package is used.
  This exercises the actual GitHub adapter's OCI pull/push protocol locally;
  it does not certify GHCR package ACLs, TLS or hosted CI.
- Against one unchanged project cache tag: legacy → 1001:1002 → 1001:1003 →
  1001:1002 → legacy each recovered only its own marker. A read-only miss
  remained a miss; a lazy hit restored an executable file and pnpm-style
  link, modified the file and published the new contents. A later
  read-only hit left the published bytes unchanged. The wrong token was
  rejected without building or publishing. Provider off made no cache lookup.
- Real-installer regression: `node test/scripts/run-rush-cache-registry.mjs real-install`
  uses the canonical consumer's Rush 5.160.0 wrapper. Restoring in a
  separate container layer reproduced `EXDEV` when Rush tried to rename a
  restored directory. With extraction and install in one exec, a real Rush
  pre-install hook observed and modified the warm sentinel as 1001:1002,
  the second install passed, and the managed project built the expected
  payload. The archive input is unmounted before Build. TypeScript, module
  ping and direct `npm test` (495/495 with `OCI_V081_MATRIX_TEMP_ROOT` unset)
  also passed locally.
- Inspected the shared toolchain image pulled from that registry (config and
  decompressed layers): no test token, checkout marker, created execution
  home or generated private marker. The three install images contained only
  the declared tree, canonical numeric ownership and the expected payload
  per identity; execution after restore observed writable files owned by
  the requested account. Phase 6 remains the separate consumer/CI gate.

## Phase 6 — Prove the consumer scenario locally, then automate it

**Model: GPT-6.2 Sol, high reasoning.** Deliverable: a fast, reproducible
consumer command and a separate integration gate for claims it cannot prove.

- [x] Extend the synthetic mixed repo and [existing engine harness](../../test/scripts/run-rush-toolchain-engine.sh).
  Exercise the real CLI and engine v0.21.12. Give the worker and at least one
  dependency a small observable project command. Assert numeric **effective**
  UID/GID inside the repo wrapper/install hook and each of the four Rush
  commands, and ownership of a newly created temp file/directory. Check
  actual writes to workspace, home/cache and Rush temp. Include a small
  Python test of the temp ownership/positive-ID rule in the mixed-toolchain
  fixture, without copying private tests or depending on host Python.
- [x] Capture the baseline/control and opted-in executions separately. Run
  the following from the prepared consumer fixture. Set `MODULE` to an
  absolute local candidate module path and `GIT_SHA` to the clean fixture
  commit (not the framework SHA); `OUT` is a private temporary directory
  outside that fixture. Substitute an exact remote module ref only for the
  final consumer smoke.

  ```sh
  dagger -m "$MODULE" call validate-metadata-contract --repo=.
  dagger -m "$MODULE" call build-and-package-oci-artifacts \
    --repo=. --targets-json='["matrix-worker"]' --git-sha="$GIT_SHA" \
    --application-image-provider=off --dry-run=true export --path="$OUT/planned"
  ```

- [x] Assert produced worker/dependency outputs, all stage markers and the
  v2 planned manifest with **only** the worker at the fixture SHA; no live
  digest, scan/sign/publish or Deploy. Run the existing managed-only control
  with its original selection. Exercise distinct nonzero UID/GID, compatible
  existing account, candidate v1/no metadata, Git source and local copy.
  Run competing identities against separate workspaces; host checkout
  ownership/content must not change.
- [x] Add small pure regressions to direct CI; add a bounded **real-engine**
  consumer smoke without registry credentials for PRs or the established
  qualification workflows. Host `id`, mocked Dagger chains and passing
  direct `npm test` are not evidence of process identity inside the engine.
  Publish only safe stage results. No credentials in PRs; real provider work
  uses a protected, uniquely scoped disposable namespace with verified cleanup.
- [x] Run `yarn install --frozen-lockfile` when needed, `npm run typecheck`,
  direct `npm test` with `OCI_V081_MATRIX_TEMP_ROOT` unset, `dagger call ping`
  and the new local engine gates. On committed candidate HEAD run
  `npm run self-check:clean` (it archives HEAD, not working-tree edits).
  Keep standard CI non-root host checks too. If a local check is blocked,
  report it; do not silently substitute hosted success for local evidence.

### Phase 6 evidence

- [Consumer harness](../../test/scripts/run-rush-consumer-engine.mjs):
  `bash test/scripts/run-rush-toolchain-engine.sh --consumer smoke`.
  The local CLI/engine handshake confirmed v0.21.12. The harness executes the
  two commands above against a clean synthetic commit; it checks real Rush
  pre/post-install hooks and the four lifecycle stages. Rush's standard wrapper
  remains unchanged (Rush validates its own bootstrap files); the independent
  Phase 4 wrapper tests cover the entrypoint boundary before installs.
  The worker and dependency use `uv` from the checksummed toolchain fixture
  to run a pinned CPython and [the stdlib-only ownership probe](../../test/fixtures/rush-consumer-temp.py).
  They also write, rename and clean up files in the workspace, home cache,
  Rush temp and system temp. No host Python, pytest, client code or token.
- The archived v0.11.0 baseline (`91e60f74d2dc3c10d0838325003db1ac77121df3`;
  synthetic commit `ba7f285bf7036d985bb29dcc77d7d14420bd0548`) reproduced
  root-owned temp output and rejected the explicit worker, while the managed
  control succeeded. The candidate smoke passed under 1001:1002 at
  `6d51ae2eb7f2ebc761c2a690327a168756fbd0e5` (consumer commit).
  Its exported v2 manifest had one planned worker, no live fields or
  evidence, and both selected build payloads matched their sources.
- `bash test/scripts/run-rush-toolchain-engine.sh --consumer local` also
  passed. The two concurrent runs kept their independent 1001:1002 and
  1000:1000 identities (existing Node account
  `be3cae87b4e3951c23669d23cf5f0dcc8294b794`). Candidate v1 reached
  the Python test as root, was rejected by the positive-ID rule, and
  exported nothing (`0b730af21e1e8ceaad7b0684a44b482d4ea67dac`).
  Without toolchain metadata, the original managed selection still packaged
  under legacy 0:0 and excluded the worker
  (`ecc286bb4fb2838eed6003510085b025a5e63d93`). All host source
  fingerprints (bytes, modes and ownership, including Git) remained unchanged.
- `bash test/scripts/run-rush-toolchain-engine.sh --consumer git` passed
  validation after authenticated read-only acquisition of synthetic commit
  `9b4981b7a139148af0f6889cba06c95ca2c81eb5`. The branch uses the production
  Git-mode Validate implementation through the SDK; no exposed host port,
  externally supplied credentials, registry operations or writable Git remote.
- [PR CI](../../.github/workflows/ci.yml) adds one separate 12-minute-bounded
  provider-off smoke with read-only permissions, no persisted checkout
  credential, and only the positive path. It keeps existing direct non-root
  npm tests. The archived baseline, local compatibility matrix and Git control
  remain local commands. No hosted run, publication or live deployment was
  attempted in this phase.
- `npm run typecheck` and direct `npm test` with
  `OCI_V081_MATRIX_TEMP_ROOT` unset passed (497/497), including direct tests
  in an isolated checkout as host UID/GID 65534 after
  `yarn install --frozen-lockfile`. `npm run self-check:clean` passed from
  temporary candidate commit `1de4196016010426f573421755f8c55dc7bbaa9c`,
  made in a separate disposable Git repository. This qualifies the local
  candidate files, not a future PR or release SHA. The shared branch and
  index were not changed; re-run on the final release candidate.

## Phase 7 — Tutorial, upgrade/rollback and release metadata

**Model: GPT-6.2 Sol, high reasoning.** Deliverable: a runnable guide an
operator can follow without client-specific knowledge.

- [x] Update the [toolchain guide](../../docs/rush-toolchain.md),
  [mixed-language tutorial](../../docs/tutorial/15-mixed-node-python-toolchain.md),
  [metadata reference](../../docs/metadata.md) and relevant package-only guide;
  include the exact tested identity-only YAML and an example retaining a
  v1 consumer's existing checksummed downloads. Show how to prove identity,
  ownership and writes **inside a project command**, run the explicit dry
  run, and interpret the manifest. Explain which steps are privileged and
  why runtime Dockerfile `USER`, setting `HOME` alone or changing the host
  runner do not solve the original problem.
- [x] Write the upgrade from v0.11.0: pin the new version before adding v2,
  no config change for other repositories, compatible base/ID requirements,
  cold/warm caches, registry policy and common failure diagnoses (account
  conflict, Git ownership, home reset, cache restore). To roll back, restore
  prior v1 or remove the v2 file **together with** restoring old consumer
  pins and cache coordinates; an old module cannot parse v2. Preserve past
  packages/evidence and accepted historical SLSA identities.
- [x] Confirm the next minor with the owner before any tag or publication.
- [x] Prepare the complete new
  `schemas/<version>/` snapshot, versioned IDs, current documentation links,
  README, examples, Action/module pins, provenance identity and verifier
  fixtures, launcher checksum manifest, site versions and workflow defaults
  per [release precedent](2026-12-11-0436_PREPARE_V0_10_2_RELEASE_METADATA.md).
  Preserve old schemas/checksums; do not bump Dagger or unrelated dependencies
  just to deliver the feature. Future release URLs are not published evidence.
- [x] Add/refresh [documentation tests](../../test/documentation-contract.test.ts)
  so the actual tutorial YAML, commands and navigation are checked. Register
  new docs in both site trees. Run clean website installs, `npm run site:check`,
  `npm run site:build`, and `npm run site:docusaurus:check`; verify the
  versioned schema and previous docs snapshot.
- [x] Rerun the documented steps with the exact example against the local
  candidate and verify the receipt/manifest.
- [x] Confirm the same commands as an ordinary host user with already
  configured engine access. This workspace's engine socket is restricted;
  do not change its permissions to make this assertion pass. The read-only
  hosted PR job or an equivalent non-root Dagger client remains the gate.

### Phase 7 local candidate

- The owner confirmed `v0.12.0` on 2026-12-11. No matching local or remote
  Git tag existed when checked. Version agreement is not authorization to
  publish; the public URLs are candidate references until Phase 8.
- Added the [v0.12.0 upgrade and rollback guide](../../docs/upgrade-v0.12.0.md)
  to both sites, with the [exact mixed-language example](../../docs/tutorial/15-mixed-node-python-toolchain.md)
  and a credential-free provider-off check. The [toolchain guide](../../docs/rush-toolchain.md)
  also documents the separately tested zero-download opt-in.
- Compared the frozen v0.11.0 docs and sidebar against an independent
  isolated generation from the tag `91e60f74d2dc3c10d0838325003db1ac77121df3`.
  The new schema snapshot reproduces all 10 root schemas except the
  versioned IDs. No historical schema, checksum entry, or docs snapshot
  was rewritten. New publications identify the v0.12.0 SLSA builder/build
  type; preserve accepted historical identities in consumer policies.
- Launcher bytes are unchanged:
  `778732b8ba411b560d1116782a71cc089e39b67fdec27e13cd87a3bdcfed70e0`.
  The candidate checksum manifest, docs, verifier and smoke defaults match.
  The release workflow also exercises the unprivileged consumer against the
  exact remote module ref after checking the expected commit. Negative ref
  validation was checked locally; the actual remote run awaits Phase 8.
- Clean `npm ci` for both sites, `site:check`, `site:build`, and
  `site:docusaurus:check` passed. Both builds serve all ten exact versioned
  schema bytes from their output tree. TypeScript and direct `npm test`
  with `OCI_V081_MATRIX_TEMP_ROOT` unset passed (499/499). Dagger and
  dependency lockfiles were not changed.
- The exact YAML and Python probe extracted from the tutorial passed
  metadata validation and explicit package-only dry run at synthetic
  consumer commit `6a22b4602e3fb0395ab176b3b2b13e1489cf8b58` with
  `MODULE=/workspace`. Verified the `1001:1002` Python receipt and sole
  planned worker artifact. The public harness also passed at consumer
  commit `1321580c7a342ce823bab467ef651888fd152434`, with CLI/engine
  v0.21.12. Both runs used the already configured engine from the local
  root-mapped session; starting that same client as an unprivileged host
  account is blocked by its Unix socket permissions. No privilege changes,
  hosted workflow dispatch, tag or package publication were performed.

## Phase 8 — Independent review, qualified release and client handoff

**Model: GPT-6.2 Astra, high reasoning, fresh reviewer.** Deliverable: a
released, verifiable path, not just a green PR or a future-version example.

- [x] Compare the final candidate and observable behavior with v0.11.0.
  Review all matrix rows, authority of the original source, cold/warm caches,
  legacy references, ownership/modes, auth boundaries, rollback and whether
  docs promise more than the tests prove. Record findings by severity,
  correct blockers and rerun affected controls; do not approve your own
  unverified fixes.
- [x] When release work is authorized, qualify the **final metadata-bearing
  commit**: normal CI, clean self-check, new consumer/restore proofs, existing
  [release smoke](../../.github/workflows/release-smoke.yml) on PR ref with
  `target_ref=<SHA>`, `expected_commit=<SHA>`, `verify_release_asset=false`,
  plus the existing protected [OCI acceptance](../../.github/workflows/oci-acceptance.yml)
  on the same ref/SHA. Verify every job and disposable registry cleanup.
  No new registry privilege for the credential-free consumer example.
- [x] With release-owner approval, merge; verify the actual main SHA. If it
  differs, qualify that SHA before creating an annotated, immutable version
  tag. Publish the release with notes/upgrade guide and launcher bytes from
  that tag. Verify Pages, public schema, public launcher SHA-256 against the
  tag/manifest/asset and a post-tag remote smoke with
  `verify_release_asset=true`, including the new identity assertions.
- [x] Prepare the English client reply **after** tagged proof: exact tag and
  guide, supported Dagger pair, tested YAML, command, expected UID/GID and
  planned artifact; distinguish their runtime identity from Rush's, with no
  assertion that we ran their private suite. Owner sends or separately
  authorizes sending. Record run URLs, SHAs, checksum, safe results and
  cleanup; archive this task in a separate task-only change per
  [task conventions](../../.ai/rules/TasksFiles.md).

### Phase 8 local review — working tree against v0.11.0

The review is of uncommitted candidate files on baseline `91e60f74d2dc`,
not approval of a release SHA. These are the findings against the pre-fix candidate:

- [x] **High — restore an existing overlapping cache without consumer edits.**
  The provider parser accepts `cache.paths: [deps, deps/lib]`. On GNU tar,
  produce an archive from a tree containing `deps/lib/package` with the
  v0.11.0 writer and those two operands. The v0.11.0 restore exits 0; the
  [candidate restore](../../src/rush-cache/resolve-plan.ts) on the same bytes
  exits 2 (`deps/lib: Not found in archive`) before Rush install. Confirmed
  on host GNU tar 1.35 and the pinned Debian base's GNU tar 1.34. It also
  affects newly written archives. Test old-writer → candidate-reader and
  candidate round trips, including a real warm install. Preserve literal
  names, checks against aliased roots and scoped extraction: do not simply
  extract the entire archive. Verify contents, not just tar's exit status.
  Keep the old image name/tag usable by projects that did not opt in.
- [x] **High — classify registry errors by operation, not arbitrary text.**
  The shared [cache-miss classifier](../../src/registry/missing-image.ts) returns
  false for a missing `rush-install-nonroot-v1-1001-403:v1` with the
  diagnostic ending `: not found` but true for the same miss with GID 1002.
  Conversely, it returns true for `GET .../blobs/sha256:...: 404 Not Found`.
  A missing referenced blob is not a missing image; a lazy publisher must
  not use that error as permission to replace a tag. Cover both adapters,
  real cold pulls with status-like image names/tags, and negative controls
  for auth, token, blob and unrelated 404 errors. Assert no fallback or
  publication for the negatives. The two classifier results were reproduced
  directly; no corrupt registry or live overwrite was needed to show them.
- [x] **Medium — make the host-side qualification observable.** The non-root
  check in [PR CI](../../.github/workflows/ci.yml) is in the direct Node test
  job, not the separate Dagger consumer job. Check the host effective UID
  in the step that launches the Dagger consumer, as well as retaining the
  existing in-container assertions. A green local smoke from a root host is
  not sufficient; leave the Phase 7 checkbox open until the hosted or
  equivalent ordinary-user run succeeds.
- [x] **Docs — align the [provider tutorial](../../docs/tutorial/04-provider-artifacts.md)
  with the [provider reference](../../docs/providers.md).** Changing only
  `run_as` does not change the bootstrap tag; it changes the install-cache
  image name, not `cache.version`. Explicitly distinguish those two
  coordinates and mention any intentional cache-path migration in the
  upgrade guide (in particular, linked cache roots are now refused).
  Keep the frozen v0.11.0 tutorial unchanged.

Controls rerun for this review: TypeScript, direct `npm test` with the
matrix temp override unset (499/499), the Dagger archive scope/alias
control, and the authenticated loopback registry's `real-install` case
(cold publish → warm restore → second real Rush install and managed build).
The provider-off worker and its dependency passed under both 1001:1002 and
1000:1000 on CLI/engine v0.21.12. The v1 worker stopped specifically at the
Python root check without an export; the no-toolchain managed control
completed as 0:0 with only its requested artifact. The combined archive path takes its policy
from the original repository; the old schema snapshot, launcher bytes,
Dagger pin and root lockfile remain unchanged from v0.11.0. No hosted
workflow, GHCR publication, tag or client notification was part of this review.

### Phase 8 cache fixes — local regression evidence

- The [archive regression](../../test/scripts/run-rush-cache-archive.mjs)
  runs the v0.11.0 tar writer and the candidate writer against the same
  overlapping declarations. Both restore the expected payload as 1001:1002
  without modifying an unselected sibling. A missing declared child still
  fails even when that path already exists in the checkout. Redundant
  declarations are still checked for linked roots. Run with
  `dagger --silent run node test/scripts/run-rush-cache-archive.mjs`.
- Both adapters now pass the requested image coordinate to the
  [shared classifier](../../src/registry/missing-image.ts). Before the fix a
  real cold pull of an image tagged `403` stopped with the pinned engine's
  exact-reference `: not found` diagnostic. The [registry matrix](../../test/scripts/run-rush-cache-registry.mjs)
  covers status-like tags, GID 403 and a bootstrap namespace containing 403;
  its real-install case includes overlapping install-cache paths and checks
  a restored marker before Rush reconciles dependencies. Read failures for
  auth, token, blob and unrelated endpoints are additionally injected at
  the SDK read boundary: both lazy adapters must return the original error,
  without a rebuild or publish. These are not claims about GHCR permissions.
- Passed on the uncommitted candidate: `npm run typecheck`,
  `env -u OCI_V081_MATRIX_TEMP_ROOT npm test` (501/501),
  `dagger --silent call self-check`, the archive regression and
  `node test/scripts/run-rush-cache-registry.mjs` on CLI/engine v0.21.12.
  The registry was disposable and local.

### Phase 8 host gate and operator guidance

- The [consumer CI step](../../.github/workflows/ci.yml) checks and prints the
  host's effective UID before invoking the existing provider-off smoke. The
  [workflow test](../../test/ci-workflow.test.ts) exercises the actual step body:
  UID zero or a failed lookup stops before launch, while a positive UID
  reaches the harness and propagates its exit status. Locally, real UID 0
  was refused and UID 65534 reached a stand-in for the command. Neither
  substitutes for a passing ordinary-host Dagger run in Phase 7.
- The [tutorial](../../docs/tutorial/04-provider-artifacts.md) distinguishes
  bootstrap inputs from the install-cache image name and tag. Its example
  coordinates are checked against the framework. The [upgrade guide](../../docs/upgrade-v0.12.0.md)
  covers linked cache roots, internal pnpm links and overlapping real paths.
  The frozen v0.11.0 tutorial was not edited.
- The first PR smoke at `dc278bee27dab89db1572bd2c1030a6b2a366f7e`
  verified host UID 1001 and project IDs 1001:1002, then caught a changed
  checkout. Reproduced locally: given the outer `GITHUB_REF=refs/pull/…/merge`
  and `GITHUB_SHA`, the pinned CLI tries to fetch that PR in the unrelated
  fixture and creates `.git/FETCH_HEAD`. Calls made **inside the fixture**
  now omit those two variables; the framework checkout and release SHA
  verification retain their real context. The post-run fingerprint still
  covers the entire consumer checkout, including `.git`.

**Done means:** a clean consumer can opt in, execute project code as the
declared non-root user from its *first* invocation, write the files it needs,
repeat the run with a restored cache where supported, and still obtain the
correct artifact. A v0.11.0 consumer that does not opt in can upgrade without
changing configuration, and neither case weakens release or deployment checks.

## Final release qualification and client handoff

- [PR #16](https://github.com/BootstrapLaboratory/rush-delivery/pull/16#issuecomment-7624496979)
  qualified `a0536ea8b64cfdb5f3b258981d061ac2fea989c2`. The annotated
  [v0.12.0 tag and release](https://github.com/BootstrapLaboratory/rush-delivery/releases/tag/v0.12.0)
  point to the separately qualified main merge `1fac6953124c7c61b5f77d926246bb2eda8297a1`;
  both commits have tree `8cbe646c12544733e52f190d698502e933bc1835`.
- [Main CI](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48809469712):
  503 tests passed; the Dagger CLI host used UID 1001 and the fixture's
  worker and dependency ran as 1001:1002 on CLI/engine v0.21.12, without
  changing the host checkout. The clean local Dagger self-check passed
  503/503; the authenticated disposable registry verified cold/warm reuse,
  rollback and a second real Rush install/build.
- [Pre-tag smoke](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48809750568)
  passed 10/10. [OCI acceptance](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48809744189)
  passed 3/3. Mixed-package recovery verified zero packages at both
  coordinates, single-image recovery passed and the eight matrix
  scenarios each recorded a cleanup re-inspection. In the first attempt,
  Rush bootstrap hit npm ETARGET while Babel parser 7.29.19 was being
  published. An empty-cache Rush 5.160.0 install succeeded, and only the
  failed hosted job was rerun on the same SHA. An extra local rejection
  probe stalled and was stopped, not counted as a pass; the full equivalent
  hosted step passed.
- [Tagged smoke](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48814841275)
  passed 10/10 using the public release asset where applicable. Downloaded
  launcher bytes matched the tag, checksum manifest and GitHub asset digest:
  `778732b8ba411b560d1116782a71cc089e39b67fdec27e13cd87a3bdcfed70e0`.
  [Pages](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48809469829)
  deployed; both public guides were checked and all ten public v0.12.0
  schemas matched the tag byte for byte.
- English client handoff prepared for the owner: use v0.12.0 and
  CLI/engine v0.21.12; retain the reviewed bootstrap fields and set
  toolchain v2 plus `run_as: { uid: 1001, gid: 1002 }`. Follow the
  [mixed-language tutorial](../../docs/tutorial/15-mixed-node-python-toolchain.md)
  and [upgrade/rollback guide](../../docs/upgrade-v0.12.0.md). Verify the
  project identity and sole planned package-only artifact at the expected
  consumer commit. The runtime USER and publication policy do not change.
  We did not run the client's private pytest suite or contact the client.
