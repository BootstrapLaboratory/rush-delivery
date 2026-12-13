# Disposable services and private failure diagnostics for managed Rush tests

Status: **Phases 1–8 complete; v0.13.0 published and post-tag verified.** Phase 3 is 5/5 on
the integrated beta.32 pair; the v0.12.0 baseline on Dagger v0.21.12
remains at 4/5. The
[integration qualification](2026-12-12-1221_STABILIZE_DAGGER_BETA32_BEFORE_MANAGED_TEST_SERVICES.md#phase-7-decision-record--integrated-feature-candidate-2026-12-13-utc)
passed locally and on GitHub at `88c8e86`. See the
[Phase 7 review](#phase-7--documentation-compatibility-and-independent-review)
for the local release candidate and its checks.
The project/operator owns the supplied engine's isolation policy; no dedicated
engine is required by Rush Delivery. See the [release record](#phase-8-release-evidence).
Baseline:
Rush Delivery `v0.12.0` (`1fac6953124c7c61b5f77d926246bb2eda8297a1`),
Dagger CLI **and** engine `v0.21.12`. Released: **v0.13.0**.
The feature is opt-in; the new CLI/engine pair applies to every upgrader.

## What must work

A repository can declare disposable dependencies for the **managed Build
stage's single selected `rush test` invocation** in
`build-and-package-deploy-targets`. Rush owns selection, dependency closure,
command lines and scheduling. Test services, their connection values and
private failure output are not inputs to install/build/lint/verify, Package,
scan, sign, publish or Deploy. A failed or inconclusive mandatory test
blocks the handoff, even in a dry run. Passing tests do not replace OCI gates.

The client reports 11 managed roots, 34 successful Rush operations and 3,027
tests with zero skips when providing PostgreSQL 17 (four roles/databases),
Redis 7 and their existing local rootless Podman service. These are **client observations**,
not upstream acceptance counts. Use a public synthetic fixture; never request
private logs, endpoints, source or credentials. Do not hardcode a client
project, environment variable, database layout or CI provider in core.

### Execution contract for the implementer

| Surface | Required behavior for the first release |
|---|---|
| Managed combined command, provider off + dry run | With an authorized matching profile, run real tests without release credentials; export a planned v2 manifest for exactly the selected artifacts and supplied SHA only after tests and cleanup succeed. |
| Same command, named live provider | Identical service/test gate. Only after success may normal Package perform its existing scan/publish/sign operations. No production deployment for qualification. |
| Valid metadata with no profile file or no matching roots | Preserve existing behavior, including legacy post-test workspace semantics. No service pull/start, test secret generation, sink requirement or global cache change. A matching profile without caller authorization fails; it never falls back to legacy tests. |
| Standalone Build/Package, explicit package-only combined command, composed workflow (including all-projects), Validate, npm release, direct Deploy | Not implicitly opted in. Preserve existing behavior; document supported surface precisely. If parity is required, first revise this matrix, authority and acceptance scope with the owner. |

Read [architecture](../../.ai/architecture.md), [conventions](../../.ai/conventions.md)
and [development/release guidance](../../docs/development.md). Continue from the
feature worktree. Local commit `2a50135` records this task, the
[baseline harness](../../test/scripts/run-managed-rush-test-services-baseline.mjs)
and the independent non-OCI controls together. The tag is the comparison
point, not the edit target. Baseline self-check evidence is recorded below.
Treat each phase's checks as exit criteria: record commit, command, status
and safe evidence; leave blocked items unchecked. Use a separate reviewer
for security decisions; small models should not weaken a failing control.
This plan does not authorize hosting, registry writes, merge, tag or client contact.

## Phase 1 — Reproduce the gap and settle two customer decisions

**Model: GPT-6.2 Sol, high reasoning.** Deliverable: small failing fixture,
passing control, and a decision record before public interfaces are frozen.

- [x] Trace the tagged [combined command](../../src/stages/package-stage/build-and-package-deploy-targets.ts),
  [Build loop](../../src/stages/build-stage/build-deploy-targets.ts),
  [target arguments](../../src/rush/rush-command-plan.ts), [build environment](../../src/stages/build-stage/build-env.ts)
  and [Validate metadata runner](../../src/stages/validate/validation-runner.ts).
  Validate binds services to metadata command steps, not to managed Rush
  tests. The package-only combined command and standalone Build share
  helpers; [workflow Build](../../src/workflow/build-package-runner.ts) has its own loop.
- [x] Starting with the [existing consumer harness](../../test/scripts/run-rush-consumer-engine.mjs),
  make build/lint succeed and a selected test fail specifically on a missing
  test connection under provider-off dry run; no exported handoff. Show
  the same test passes with a real disposable backing service independently.
  Use the pinned CLI/engine handshake, not `ping` alone.
- [x] **Q1 — shared test environment accepted.** The client verified all four
  disposable PostgreSQL URLs in scope during **one** `rush test` with the
  original project selection. Selected test processes, including dependencies
  Rush schedules, share a trust boundary. Separate DB roles restrict what a
  given login can do; they do not hide sibling URLs. Do not split invocations,
  add package-specific wrappers or promise per-package credential isolation.
  The required isolation is between **test and every other step**.
- [x] **Q2 — Docker Engine API contract confirmed.** The two sandbox suites
  use the Python Docker SDK, not a Docker CLI, build service or registry.
  They need the [conformance matrix below](#docker-engine-acceptance-matrix).
  This settles what to prove, **not** which backend is safe or available.
  Engine support is opt-in for repositories, but required for this client's
  profile. A PG/Redis-only result is not completion of this request.

### Confirmed test fixture

| Fixture input | Public acceptance shape |
|---|---|
| PostgreSQL 17 | Four separate databases and four non-superuser login roles. Expose one generated test URL per application: `CONTROL_PLANE_TEST_DATABASE_URL`, `DATABASE_URL`, `GITLAB_TRACKER_ADAPTER_DATABASE_URL`, `GITLAB_REPOSITORY_ADAPTER_DATABASE_URL`. Grant `CREATEDB` only to roles whose tests create/drop temporary databases; never give tests the bootstrap/admin login. |
| Redis 7 | Control Plane uses logical database **15**. The repository chooses the connection variable; the client did not specify its name. |
| Sandbox engine | The operator explicitly supplies a Docker-compatible socket. Rush Delivery projects it as test-only `DOCKER_HOST`. Pytest needs the API, not access to workload ports. No ambient daemon discovery. For its managed runs, this client requires its operators to supply a job-exclusive engine/store. |

These are values for the example and synthetic fixture, not reserved application
names or mandatory service versions in the framework. Treat connection values
and private test output as test-only in both dry and live runs.

### Docker Engine acceptance matrix

Phase 3 must prove each row on the pinned Dagger CLI/engine pair; Phase 6 must
exercise the same contract through the managed entrypoint. Record each row's
result with safe evidence. A reachable API or a matching inspect response alone
does not establish that the workload can use the requested feature.

| ID | What the synthetic client must demonstrate |
|---|---|
| D1 — client and image identity | Python `docker.from_env()` and `ping()` reach the explicitly supplied endpoint. Have approved, platform- and digest-pinned bytes available under `alpine:3.16.3` for both helper and workload. Look up the tag, require nonempty `RepoDigests`, then resolve the returned repository digest **locally to the same image**. A config ID, tag alone or successful archive import is insufficient. Neither suite pulls, builds or pushes images, or receives registry credentials. |
| D2 — container lifecycle | Create/start helper and workload, list using a label filter, inspect state and exit code, exec a command, read known stdout/stderr with bounded `json-file` logging, and exercise the `none` driver without requiring output from it. Exercise stop and kill on cancellation and remove the containers. |
| D3 — networking | Exercise `network_mode=none` and separately create an **internal bridge**, attach a workload, inspect its private IP and form the `:3000` URL. Assert no ports are published; do **not** require an HTTP request to that URL. Remove the bridge. |
| D4 — storage | Use a **named, size-limited tmpfs volume via the local volume driver** as a shared workspace between helper and workload. Also mount a separate container-local `/tmp` tmpfs. Round-trip known bytes between pytest's temporary directory and a container via `put_archive` / `get_archive`; no host bind mount. Verify sharing and remove the volume. |
| D5 — workload security and limits | Run workloads as `65532:65532` (distinct from the outer Rush `run_as`), with read-only rootfs, all capabilities dropped, `no-new-privileges`, seccomp enabled and init. Verify effective CPU, memory/swap and PID limits using bounded probes or effective runtime controls, not the requested config alone. For workspace size, prove a small write succeeds and a bounded write beyond the configured quota fails **because the workspace is full**, not because of permissions or OOM. |
| D6 — stage boundary and fixture cleanup | Keep the source endpoint live. The selected test gets the explicit socket; framework-created project processes before test and after it get neither the socket nor `DOCKER_HOST`. Do not mount it into helper/workload containers or project release credentials into tests. In the synthetic fixture remove only this run's labelled resources, including cancellation/failure controls. Never prune the engine or discard its image store. This tests the framework's handoff, not cross-job isolation of the engine. |

**Full 11-root acceptance rule:** Both required sandbox suites must be collected and actually
run, each with at least one executed test, zero skips and a successful result.
They can skip when the daemon is unreachable, so a green pytest/Rush exit alone
is insufficient. This is a gate for these suites, not a framework-wide ban on
skips or a requirement for every Rush project to use pytest.

### Phase 1 evidence and handoff

- The released module chooses targets from `ciPlan.deploy_targets` and runs
  Rush with one `--to` per selected root. The Build loop installs Rush, applies
  build-wide environment, and chains `build → lint → test → verify`; it
  does not invoke the Validate metadata runner. Package consumes the built
  directory, so an exec error prevents a successful handoff. Provider-off
  and dry-run options do not skip the lifecycle.
- Local reproduction command on the pinned Dagger pair (Node 24, generated
  module SDK already available; use the repository's normal `dagger develop`
  setup if missing):

  ```sh
  node test/scripts/run-managed-rush-test-services-baseline.mjs
  ```

  The [harness](../../test/scripts/run-managed-rush-test-services-baseline.mjs)
  creates a committed synthetic consumer; the negative calls the published
  module tag, not a worktree patch. For fixture
  `1c9432558fbbbf514808430f6f1c3b271bf155ca`, actual Build/Package handshake
  matched `v0.21.12` on both sides, build and lint wrote receipts, and test
  observed both receipts under `1001:1002` before refusing the missing
  fixture URL. No Verify success marker or export; the Git checkout
  fingerprint did not change.
- On the **same fixture commit**, an independent SDK control ran Rush
  install, build and lint, then the original selected `rush test` with
  a digest-pinned PostgreSQL 17 service attached only to that command.
  The fixture used a generated password, no host port or persistent
  volume, and checked a real temporary-table insert/read inside the test.
  The control observed the SQL result `42`, stopped the service and left
  the checkout unchanged. This is diagnostic evidence, not a supported
  service-binding option, a production readiness/role-isolation proof,
  or a reproduction of the client's 11 targets or private tests.
- Baseline workspace `main` at `2bd27fbf736a99645648da0f7e9419d0f430e278`
  differs from the tag only in the previous release task archive.
  `npm run self-check:clean` passed (503/503) and `npm run typecheck` passed.
- The client's follow-up settled Q1/Q2 above. The four-database/Redis setup,
  the two Docker suites and the zero-skip gate have **not** been qualified
  by Rush Delivery. The single-service control is not evidence for them.

## Phase 2 — Specify opt-in metadata, selection and authority

**Model: GPT-6.2 Astra, high reasoning.** Deliverable: reviewed contract and
example before implementation. Attach the decision to this task.

- [x] Default design: one optional, versioned, repository-owned test-services
  file (proposed `.dagger/test-services/rush.yaml`), not Deploy/Validate
  metadata, a toolchain schema bump or a list of new CLI flags. Sketch one
  complete example using the confirmed fixture: aliases, pinned images/ports,
  setup/readiness, all four application URLs, Redis DB 15 and the test-only
  engine endpoint. Show how the selected profile requires a ready engine and
  preserves one Rush invocation. Keep private diagnostics optional and separate.
  Mark proposed syntax as such until tested.
- [x] Decide whether activation is for each nonempty managed selection or
  only matching selections. Prefer explicit opt-in with a documented
  selector; if transitive membership is supported use Rush's actual selection,
  not a new dependency resolver. Specify dependencies, duplicates, unknown
  targets, empty/disjoint selection, two matching profiles and collisions;
  deterministic result or clear rejection, never order-dependent overrides.
- [x] Specify how to read definitions from the original trusted repository, not a modified
  Build directory or artifact. Define where full-repo static validation
  rejects invalid files vs. where a valid unselected service is never resolved
  or started. Reject unsupported versions, unknown keys, duplicate mapping
  keys/aliases/env names, invalid refs/ports/IDs, unsafe paths/references,
  unresolved dependencies/cycles and ambiguous setup. In Phase 4 test runtime parser
  **and** published JSON Schema; don't pretend schema alone checks references.
- [x] Specify **who supplies what**. Prefer fresh generated disposable
  service credentials, scoped setup/admin access separated from test app
  roles; typed secret injection, no plaintext connection strings in YAML,
  interpolation through a shell, broad host-env inheritance, lookup in
  `deploy-env-file`, or registry/SSH/signing credentials for tests.
  Reject collisions with build `pass_env`/`map_env`, protected inputs and
  execution environment such as `HOME`/`PATH`; no implicit precedence.
  Preserve the framework/toolchain inputs and existing UID/GID contract;
  no caller-supplied Build environment is forwarded to opted-in tests in v1.
- [x] Define the persistence contract: opt-in tests are a gate over post-lint
  inputs; **default to discarding their filesystem writes**. Document that
  verify/package cannot depend on test-generated files in this mode. If an
  approved case needs an output, design an explicit, independently checked
  handoff first. Never return the entire test workspace or retain raw logs
  to preserve incidental behavior. Legacy mode remains unchanged.

### Proposed v1 file (design only; v0.12.0 cannot use this)

One optional file, `.dagger/test-services/rush.yaml`. Each profile describes
one indivisible environment. This example assumes the named roots exist in
the fixture mesh. A consumer substitutes **its managed roots**, not the names
of four packages that happen to fail. The root list can include all eleven.

```yaml
version: rush-delivery-test-services/v1
profiles:
  managed-integration:
    when_any_managed_root: [control-plane, execution-plane]
    platform: linux/amd64
    bootstrap_passwords: [pg-admin]
    generate_passwords: [control, execution, tracker, repository, redis-app]
    services:
      pg:
        image: docker.io/library/postgres:17-bookworm@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7
        port: 5432
        secret_env: {POSTGRES_PASSWORD: pg-admin, CONTROL_PW: control, EXECUTION_PW: execution, TRACKER_PW: tracker, REPOSITORY_PW: repository}
        files:
          - {source: init-pg.sh, mount: /docker-entrypoint-initdb.d/10-apps.sh}
        ready: {argv: [pg_isready, -h, '127.0.0.1', -U, postgres], timeout_seconds: 60}
      cache:
        image: docker.io/library/redis:7-bookworm@sha256:6b645a37f49b0546582468706b32e71a8b7fbb5ba4583d0f9e27a8004716b738
        port: 6379
        secret_env: {REDISCLI_AUTH: redis-app}
        files:
          - {source: start-cache.sh, mount: /fixture/start-cache.sh}
          - {source: probe-cache.sh, mount: /fixture/probe-cache.sh}
        command: [/bin/sh, /fixture/start-cache.sh]
        ready: {argv: [/bin/sh, /fixture/probe-cache.sh], stdout_equals: PONG, timeout_seconds: 30}
    test_urls:
      CONTROL_PLANE_TEST_DATABASE_URL: {service: pg, scheme: postgresql, user: control, password: control, path: control}
      DATABASE_URL: {service: pg, scheme: postgresql, user: execution, password: execution, path: execution}
      GITLAB_TRACKER_ADAPTER_DATABASE_URL: {service: pg, scheme: postgresql, user: tracker, password: tracker, path: tracker}
      GITLAB_REPOSITORY_ADAPTER_DATABASE_URL: {service: pg, scheme: postgresql, user: repository, password: repository, path: repository}
      CONTROL_PLANE_TEST_REDIS_URL: {service: cache, scheme: redis, password: redis-app, path: '15'}
    docker_engine:
      preload:
        - tag: alpine:3.16.3
          source: docker.io/library/alpine:3.16.3@sha256:b95359c2505145f16c6aa384f9cc74eeff78eb36d308ca4fd902eeeb0a0b161b
```

**How to read the example.** The PG pin comes from the baseline harness;
Redis and Alpine pins identify image indexes from the public registry, not
qualified runtimes. Resolve and verify the chosen platform's manifest and
the local tag/digest relationship in Phase 3. `docker_engine` is a required
capability **when present**; omission requests no daemon and no `DOCKER_HOST`.
There is no backend image, host endpoint or privilege toggle in repository
YAML. `preload` declares required image identity; the operator makes the
pinned bytes available before testing (an existing verified copy is fine). Verify the local tag and
digest; do not silently pull from pytest. The Redis variable
name is illustrative, not required by the client.

The named scripts are **consumer-owned fixture inputs**, not files to add
in Phase 2. Their contract for the later runnable tutorial:

- `init-pg.sh` runs through the stock image's fresh-cluster init hook. Using
  its four application passwords, create matching login roles and databases
  with each role as its own database owner. Revoke public access to the four
  DBs, grant connection only as intended. No superuser, role creation or
  replication for application roles; demonstrate `CREATEDB` on the execution
  role as a fixture choice, not a claim about a particular customer's suite.
  Initialization failures must prevent readiness. The TCP probe waits for the
  final server, not the temporary init socket. Prove an authenticated query
  with each application URL in acceptance, not just `pg_isready`.
- `start-cache.sh` runs the pinned image's Redis server in the foreground
  with authentication, using the generated password in a mode-0600 config
  on private ephemeral storage; no secret on argv or printed output. The
  setup script must drop to the image's Redis account before writing the
  private config and starting Redis (do not assume a shell CMD drops UID).
  Check config ownership/readability and the server's actual UID.
- `probe-cache.sh` uses that same account and reads the generated password
  from the service-private 0600 config into its own `REDISCLI_AUTH` (not
  argv), then executes authenticated PING. Do not rely on secret environment
  inheritance in Docker healthchecks. Compare stdout privately; tests then
  read/write via their URL for DB 15.

The service map key is its private DNS alias; `port` is internal, never
published. Default to image entrypoint/CMD; `command`, if present, replaces
CMD only. Run probe argv inside the individual service without shell
expansion; require exit zero and, if given, exact trimmed stdout, within
one overall deadline including retries. One fresh high-entropy URL-safe
password per declared ID per invocation; `secret_env` routes opaque secrets
to that service only. `test_urls` constructs a URL from typed components
(declared alias/port, percent-encoded credentials and one path segment);
inject the **whole URL** as a secret. No URL templates, host overrides,
shell evaluation, literal passwords or references to host variables.

### Who may activate a profile

The checkout requests resources; the
operator grants permission for **this invocation**. Append one optional
boolean `allowTestServices` (CLI: `--allow-test-services=true`, default
false) to the managed combined method only. It authorizes the entire matched
profile, including its service scripts; it grants no endpoint by itself. Do not derive it from
YAML, plan mode, Git SHA, provider selection, deploy env or ambient variables.
It is a permission check, not proof of identity. The trusted invoking job or
local operator must verify the exact checkout **and pipeline definition** they
authorize. A repository-supplied SHA cannot establish trust in a caller-supplied
[Directory](../../src/index.ts). No service-enabled runner/control channel may
be callable by untrusted PR code; an in-process boolean is not a security
boundary against someone who controls the invoker. An adapter that cannot
enforce that distinction must leave the permission off.

### One explicit endpoint, scoped to test

Local CLI and CI use the **same transport and validation**. The module does
not classify an endpoint as shared or dedicated, accept an isolation-mode
flag, restrict Docker API operations, or claim that a reachable endpoint is safe.
Docker-in-Docker, Podman-in-Dagger and VMs are not prerequisites.

| Owner | Required action | Boundary |
|---|---|---|
| CI platform or local operator | Select an engine suitable for this project and its trust boundary; make declared fixture images available. For trusted local code this may be the operator's existing shared engine. | Operator owns isolation, network reachability, image-store contents, lifecycle and recovery. No path, ping, engine version or empty inventory proves exclusivity. |
| Trusted invoker | For a matching OCI profile, grant `allowTestServices` **and explicitly supply** the test endpoint. Proposed v1 transport: optional typed Dagger `Socket` named `testEngineSocket` (`--test-engine-socket`) on the managed combined method only. Supply the actual socket capability, not a path in repository YAML. | The grant does not discover an engine. The socket may target the same engine as the caller's CLI only if the caller explicitly passes it. No implied support for arbitrary TCP/TLS `DOCKER_HOST` strings. |
| Rush Delivery | Before Build check selection, permission and presence of the required capability. After lint, project that capability only into the isolated test branch at a private path usable by the configured Rush UID/GID; set `DOCKER_HOST` there. Run bounded readiness and local image identity checks in that boundary. On exit close access before downstream work. | No auto-provisioning, socket guessing or fallback to `DOCKER_HOST`, Docker contexts, the runner socket, Deploy socket or scanner socket. No implicit engine in provider-off mode. No connection in install/build/lint/verify/package/deploy, artifacts, unrelated services or helper/workload containers. |

Document this warning: **Processes in the test step receive the authority of
the supplied endpoint.** They can access resources the endpoint exposes, not
just labelled fixture containers. Stage scoping does not revoke permissions
at the engine, undo side effects, police network routes, or isolate registries,
other jobs and release infrastructure behind that endpoint. Do not run
untrusted test code against a privileged/shared daemon. Keep release secrets
out of the project test environment; operators must also keep them out of
the supplied engine's reach. Do not treat an unusable socket as permission
to provision a replacement.

**Separate client CI acceptance (operator-owned, not a Rush Delivery phase or
release gate).** This alpha client currently has no managed job runner. For
its managed deployments it requires a fresh job-owned engine and exclusive
writable store. Its CI/operator must demonstrate separation from other jobs
and release resources, guarantee engine/store destruction at job end (including
failure, cancellation or loss of the client), and observe cleanup externally.
An empty inventory alone is not destruction. A trusted local comparison on a
shared engine proves none of these claims. Other teams can set different
policies; the module accepts the same explicit socket in all cases.

### Selection, validation and refusal rules

| Input or event | Proposed result |
|---|---|
| File genuinely absent | Existing path, including legacy post-test workspace, even if caller grants permission. Only a confirmed missing component under a checked real directory counts as absent. |
| File present at static metadata validation | Parse the original repository file and validate **all** profiles against the managed inventory, even unused ones. Check referenced setup files locally. No secret generation, image registry access, engine startup or diagnostics connection. Invalid metadata fails validation even for an empty selection. |
| Valid file; supported managed entrypoint | Use [normalized CI plan roots](../../src/ci-plan/parse-ci-plan.ts) after the [managed inventory check](../../src/metadata/dagger-metadata-contract.ts). Match exact, case-sensitive intersection with each selector. Plan duplicates are already deduplicated preserving first occurrence. Do not reorder or augment Rush args. Unknown/package-only plan targets retain existing rejection. |
| Empty/disjoint selection or only a transitive match | Zero matches: unchanged legacy path. Do not inspect Rush's dependency graph for matching. To cover a dependency's tests, list the roots that select them. |
| Exactly one match; caller permission absent or false | Reject before Build or any service side effect, even when provider is off or this is a dry run. YAML alone cannot grant access. |
| One authorized match requires OCI; no explicit test engine supplied | Fail **before Build**, before provisioning test services and before any Package/export/sign. Safe reason: `The selected test profile requires an explicitly supplied OCI endpoint. No test engine socket was supplied.` A present but unusable supplied connection fails its test-boundary readiness check; no fallback. |
| One authorized match, prerequisites satisfied | Start only framework-owned services after lint. All selected roots and their Rush-scheduled dependencies share the profile in the single test invocation. A PG/Redis-only profile needs no engine. With no selected OCI requirement, never connect to or project an engine, even if a capability was supplied. |
| Two or more matching profiles, including through different roots | Reject before Build with the matching profile IDs; no merging, priority or provisioning. Reject duplicate roots within a configured selector at static validation, unlike repeated input plan roots. |
| Other entrypoints | Never activate profiles. Existing full deploy-inventory validation may reject invalid metadata. Preserve the [release-only validation boundary](../../src/metadata/metadata-contract.ts): when deploy metadata is not required, do not load this file or require a mesh. |

For profile discovery, inspect each existing path component of
`.dagger/test-services/rush.yaml` **without following links**. Intermediates
must be real directories; the final file, when present, must be readable and
regular. Reject wrong type, symlink (including dangling or ancestor link),
permission/I/O error or indeterminate lookup. Apply the same containment
rule to setup sources. A negative regular-file predicate is not proof of
absence; the current [Dagger metadata adapter](../../src/metadata/dagger-metadata-contract.ts)
does not by itself distinguish all of these cases.

Public diagnostics start at discovery, **before parsing**. For this file,
replace parser/schema/I/O exception text with a fixed reason code, canonical
metadata path, optional numeric line/column and known schema field. Never
include a source excerpt, unknown key/value, unvalidated path, argv, URL,
raw stdout/stderr or the original nested error. Do not pass an unsanitized
exception to the existing metadata issue formatter. Apply the same rule to
startup, readiness and cleanup failures; sanitize at source, before Dagger
or CI emits output, not merely when formatting the final summary.

Implement a closed schema and a strict YAML reader in Phase 4. Require the
shown top-level keys, at least one profile and a nonempty distinct selector
of known managed roots. Require at least one service or engine per profile;
unused optional maps/lists may be omitted. Reject unknown versions/fields,
duplicate YAML keys, merges/anchors, empty IDs, duplicate declarations,
unused password IDs and unsupported service relationships (v1 has **no**
service-to-service dependencies or setup DAG, so cycles are unrepresentable).
Repeated references to the same declared password by its service and URL
are intentional. Each URL must reference its own service's declared
application password, never a bootstrap secret.

**Secret ownership rule:** declare bootstrap-only IDs separately, never
infer them from environment variable spelling. In the example,
`pg-admin` belongs only to the separate `bootstrap_passwords` list;
only `generate_passwords` IDs are eligible for `test_urls`. Both kinds
may be projected into their owning service's `secret_env`; reject reuse
across services or ambiguous ownership. Never expose a list of raw
passwords to Rush.

For static fields accept lowercase DNS-label service/profile/secret IDs,
distinct uppercase environment names, integer ports 1–65535 and readiness
deadlines 1–120 seconds. Restrict v1 URLs to the shown schemes and shape;
reject delimiters in alias/user/path inputs, absolute URLs and query parts.
Require explicit supported platform and digest-pinned public image refs;
unique preload tags, no tag-only sources. Disallow reserved engine alias
(`test-engine`) even if engine omitted. Setup sources must be regular files
under the original `.dagger/test-services/` (no absolute paths, traversal,
symlinks or special files). Only read-only file mounts into `/fixture/` or
`/docker-entrypoint-initdb.d/` on that service; reject traversal, duplicate
destinations and symlink escapes. No checkout mount, volumes from the host,
host port publishing, generic capability grants or sockets in YAML.
Runtime reference/ownership/containment checks supplement schema validation.

### Visibility and persistence

| Operation | What it may see | What must not cross this boundary |
|---|---|---|
| Framework validation / provider preflight | Original metadata, selected roots; existing provider validation may consume explicit operator inputs. | No fixture values at validation. Never forward provider/deploy env files or protected inputs to project commands. |
| Rush install / build / lint | Existing toolchain/identity and the stage's approved Build projections at their existing point of injection. | No fixture bindings, endpoints, setup files mounted as services, or diagnostics sink. |
| Service setup / readiness | Each framework-owned service gets only its image, approved setup files and assigned secrets. Engine preload belongs to the supplier. | No engine socket in PG/Redis; no release identity, full workspace, other service's credentials or shared runner socket. No admin credential to tests. |
| One selected Rush test | Isolated post-lint inputs, clean trusted toolchain defaults and configured identity, framework-set lifecycle values, shared app URLs and (only if required and supplied) the explicit test socket and its `DOCKER_HOST`. | Do not inject Build projections, release credentials, service admin password, registry config, any implicit socket, private sink handle or reusable writable cache. Authority behind the chosen socket is the operator's responsibility. |
| Verify / Package / scan / sign / publish / Deploy | Resume from the **pre-test post-lint** state only after the test gate and confirmed cleanup. Each stage receives only its existing grants. | No test environment, service handles, writable test caches, test-created files, JUnit data or raw stdout/stderr. |
| Framework failure collector | Optional, operator-supplied private destination outside the checkout, limited to this invocation's diagnostics. | No destination in YAML; neither tests nor services receive it. Without a sink still fail, report safe stage/identifiers only. No fallback to public logs. Transport is a Phase 3/5 decision, not a flag approved here. |

No Build-env passthrough field in v1. Reject `test_public_build_env` as an
unknown key. Never copy any `pass_env`, `map_env` or `dry_run_defaults`
output, directly or via an alias, into an opted-in test or service. Build
and Verify retain their existing environment contract. Consequently tests
that require an existing Build projection cannot use v1 unchanged; no
opt-in means no change. The client fixture needs only generated inputs.
This rule does not depend on enumerating provider credentials: the current
[provider activation](../../src/application-images/activation.ts) returns no
protected names when off. Do not fetch provider metadata/values to enable
the feature. Keep the existing live provider preflight and its refusals.

Reject fixture-output collisions with the selected Build projection names,
even for equal values. Reserve control/toolchain names (including `PATH`,
`HOME`, `FAILURE_MODE`, `GIT_SHA`, `DRY_RUN`, `ARTIFACT_*`, loader
overrides and `DOCKER_*`); only the framework can inject `DOCKER_HOST`.
Validate structural conflicts statically and selection-dependent conflicts
before execution. Reconstruct framework-owned values (e.g. `FAILURE_MODE`)
from trusted constants/toolchain setup, not from a flattened Build env.
Never put release keys in source, build outputs, caches or a base image;
environment filtering cannot sanitize those bytes.

Construct the test environment from approved inputs; branching an existing
Build container that still carries disallowed environment values is not
sufficient. Setup script *source* is ordinary repository content and must
contain no credentials; the service-only mounts and generated values are
not part of that content. Evaluate the one test exec before Verify; do not
continue from its container.
Isolate writable checkout, HOME, temporary files and all caches, including
cache mounts; do not reuse cached successful test results. Preserve
required installed inputs without sharing writable backing. If this cannot
be proven, stop in Phase 3. No test-generated output handoff in v1.

**Cleanup is part of the gate.** Track acquired resources as they are
created, including partial setup. After success, failure or cancellation,
stop/release framework-owned services and discard the engine-bound test
branch within a bounded deadline. The framework neither destroys nor waits
for destruction of the supplied engine or image store.
An issued stop request alone is not confirmation. No Verify, Package, export,
publish or signing until mandatory tests **and** cleanup succeed. Unconfirmed
cleanup after green tests is a failed run. If tests/setup already failed,
preserve that primary reason; report a safe secondary cleanup code. Neither
failure permits handoff. On session loss, require and externally verify
expiry/reaping of framework-owned services, not of the operator's engine.

**Who checks the suites?** Rush still schedules exactly the requested roots
and their dependencies. Each selected suite owner fails its project test
command for a missing, empty, skipped, errored or failed expected suite.
A partial selection owes no results from packages Rush did not schedule.
Supplying the engine does not add packages to that selection.

For the full synthetic 11-root plan, designate **one of those roots** as the
fixture's acceptance coordinator with ordinary Rush dependencies on the two
suite producers. In the fixture's test graph, its check runs after those
producers, even if a producer exits zero without running pytest. It compares
fresh invocation-local receipts to **two fixed expected suite IDs**, not to
the set of reports discovered. Require successful pytest exits, positive
executed counts and zero skips/errors/failures per ID. Missing, stale or
unreadable results fail this same Rush invocation before handoff. Start
with an empty private results area and require real execution (no cached
receipts or coordinator). The qualification harness checks the full plan
and actual coordinator execution separately. This is a fixture design, not
a new core hook, global pytest policy or change to a consumer's graph.

### Phase 2 review disposition and regression cases

These are design decisions and **future** test oracles. They are not engine
test results. Use the same cases for dry and live where applicable.

| Review point | Positive and refusal controls for the implementing model |
|---|---|
| R1 — external permission | One match + permission → eligible only if all requested capabilities are supplied. Default/false grant → refusal before Build even with a supplied socket. An OCI profile with permission but no supplied socket → missing-explicit-endpoint error. PR adding YAML cannot grant authority. Grant with no match → legacy; no daemon or service. |
| R2 — Build env | With provider off, map a synthetic signing canary to `PUBLIC_LABEL` as a Build input. Build may see the alias; opted-in test/services must see neither name nor value, even via dry-run defaults. Attempted passthrough key → static refusal. Check ordinary legacy Build-env behavior without a match. Never use real keys. |
| R3 — suite scope | Full 11-root run → two fresh suite IDs, zero skips each. Remove a producer's entire report but leave its exit green → coordinator fails before Package. A subset selecting only one suite owner checks that suite only; a subset selecting neither owner nor coordinator needs no reports. Same Rush args, no added operations. |
| R4 — file discovery | Missing directory/file under a verified parent → legacy. Directory at file path, final/ancestor symlink, dangling link, read/stat failure or wrong ancestor type → safe error before provisioning. Repeat with empty/disjoint selection under full validation. |
| R5 — cleanup | Tests green + unconfirmed test-branch closure or framework service cleanup → no Verify/export/publish/sign. Test failure + cleanup failure → test remains primary; cleanup reported separately. Confirm test-created resources are removed, the supplier's endpoint remains under its owner's control, and unrelated resources are untouched. |
| R6 — diagnostic privacy | Invalid YAML with a synthetic secret in a broken line/unknown key (also unselected), and a failing readiness probe emitting a canary → useful fixed public stage/reason, no canary in parser text, CLI output or engine traces. Check without a private sink. |

**Handoff:** R1–R6 were rechecked against this amended design (static review
only). No code, schema, runtime approval or release decision follows from
this record. Apply the cases above during qualification; if any boundary
cannot be demonstrated, stop and bring back the evidence. Do not weaken
the contract. See Phase 3 for subsequent local evidence.

## Phase 3 — Feasibility gates on the real pinned engine

**Model: GPT-6.2 Astra, high reasoning.** Deliverable: local, disposable
experiments with positive and refusal cases; no production access.

### Local checkpoint — nested Docker startup refused (2026-12-12 UTC)

At source HEAD `2bd27fb`, the local Dagger connection handshake reported
client **and server** `v0.21.12` (confirmed with `dagger --progress=plain
core version`). Tested the public `docker:29-dind-rootless` **linux/amd64
manifest** pinned below, as an ordinary Dagger container with its default
image user, no extra capabilities, socket bindings, checkout or host mounts.
The image pulled, `id -u` returned `1000`, and the binary reported
`rootlesskit version 3.4.0+dev`. A separate exec of `rootlesskit true`
then failed with **operation not permitted**. This control asks RootlessKit
to launch a no-op child, not a workload. No nested daemon or test endpoint
was created. The result does not identify which kernel policy refused it.

Reproduce from the Rush Delivery checkout with its generated SDK and Node 24:

```sh
dagger --silent run node --input-type=module <<'JS'
import { connection, dag } from "./sdk/core.js";
await connection(async () => {
  const c = dag.container({ platform: "linux/amd64" }).from(
    "docker.io/library/docker:29-dind-rootless@sha256:19cdef657bc34e7273c481170fca126ece4ec0ac3c5d942896f29196b883aa19"
  );
  console.log((await c.withExec(["id", "-u"]).stdout()).trim());
  console.log((await c.withExec(["rootlesskit", "--version"]).stdout()).trim());
  await c.withExec(["rootlesskit", "true"]).sync();
});
JS
```

| Gate | Recorded result |
|---|---|
| Ordinary nested rootless Docker candidate | Startup prerequisite refused. Reject this candidate **on this runner under the agreed permissions**. The official [rootless-in-Docker notes](https://docs.docker.com/engine/security/rootless/tips/#rootless-docker-in-docker) describe a privileged outer container; this attempt did not request one. |
| D1–D6 | Not qualified. No Docker SDK ping, preload, digest lookup, container, quota or isolation check ran against a nested daemon. The client's engine remains a separate observation. |
| PostgreSQL/Redis, one-shot test workspace and private failure diagnostics | Independent of this refusal; see the subsequent checkpoint below. |

### Local checkpoint — disposable rootless Podman (2026-12-12 UTC)

The client's passing run used a pre-existing rootless host Podman socket
and a pre-populated Alpine image store. Inventory reports `6.3.0-dev`, not
a version captured by that run. It is evidence for their suites' API usage,
not clean startup, image preload, or per-run engine disposal.

Starting from `2a50135`, run the [startup probe](../../test/scripts/run-managed-rootless-podman-probe.mjs)
from the checkout: `timeout 120 dagger --silent run node test/scripts/run-managed-rootless-podman-probe.mjs`.
CLI/engine handshake: `v0.21.12/v0.21.12`. Public `quay.io/podman/stable`
linux/amd64 manifest `sha256:3c692f6ec1adc26503f4d394f81d0e64ec3eefbfab97c3c02f990430354f165f`
reported **Podman 6.2.1**. The ordinary container ran as image user `podman`
(1000:1000), with subordinate UID/GID entries, a fresh graphroot/runroot
and VFS storage. The service attempted to bind a private Unix socket inside
the container. No host files, sockets, port publication or added privileges.

**Result:** `podman system service` exited **125** before a successful local
`/_ping`; its error contained `cannot clone: Operation not permitted` and
`cannot re-exec`. The probe reports this specific refusal as exit **42**,
not a passing test or outer timeout. No separate Python client, preload,
digest lookup or D1–D6 workload checks ran: there was no usable API to
qualify. This identifies the refused operation, not the precise host policy
or a limitation of all Podman versions or Dagger runners.

### Local checkout control — explicit socket versus shared engine (2026-12-12 UTC)

Run `timeout 400 dagger --silent run node test/scripts/run-managed-test-socket-boundary.mjs`.
The [transport prototype](../../test/scripts/run-managed-test-socket-boundary.mjs)
uses a synthetic checkout and an invocation-local recording Unix socket
outside it. The listener only answers one HTTP route; it **never forwards**
to a daemon. The real CLI's ambient host Podman configuration stays in place.

- Handshake confirmed Dagger CLI and engine `v0.21.12`. With input omitted,
  this **prototype**, not the released command, returned the prerequisite
  message with zero builds and zero requests. With the typed Dagger socket
  explicitly supplied, the selected Rush test as `1001:1002` received its
  unique run token from exactly one `GET /_ping`. Actual Rush build, lint
  and verify subprocesses had neither `DOCKER_HOST` nor a connectable socket
  at the projected path (ENOENT). Verify ran on the post-lint sibling while
  the listener remained live. The source checkout fingerprint was unchanged.
- Separately, as the **operator** through the devcontainer Docker CLI 29.5.2
  against the existing Podman 6.3.0-dev (not via a socket in project tests),
  inspected already-cached `alpine:3.16.3`: two RepoDigests, first digest
  resolved locally to the same image ID. With pulls disabled, a disposable
  linux/amd64 workload ran as 65532:65532, no network, read-only rootfs,
  zero effective capabilities, no-new-privileges and seccomp filter mode.
  Effective cgroup values: memory 64 MiB, swap 0, PID limit 32, CPU quota
  50000/100000. A bounded write exceeded its 1 MiB local tmpfs with ENOSPC.
- Two **overlapping** containers shared a named local-driver tmpfs: a helper
  wrote a marker, the workload read it and exceeded the 1 MiB volume quota
  with ENOSPC. The first, sequential attempt (no live mount between
  containers) did not pass the readback/quota control; do not use that run
  as sharing evidence. Removed the probe-owned containers and volumes, and
  checked the overlapping run's label inventory was empty. Did not touch
  the supplier's engine lifecycle or remove the cached image.

These historical controls establish the baseline, not an end-to-end SDK pass.
Use the real endpoint results below to assess the proposed transport. Do not
infer permission from the Dagger CLI's ambient `DOCKER_HOST`.

### Real endpoint results and exit criterion

On 2026-12-12 UTC the [transport harness](../../test/scripts/run-managed-test-socket-boundary.mjs)
and [Python probe](../../test/scripts/lib/managed-test-oci-probe.py) exercised an
explicitly supplied Unix socket from **one selected non-root Rush test** in a
synthetic checkout. Dagger CLI/engine `v0.21.12/v0.21.12`, Rush `5.160.0`,
pytest `7.2.1`, Python Docker SDK `5.0.3`, rootless Podman `6.3.0-dev`,
`linux/amd64`. Reproduce from probe commit `d4aa113`, with Node 24 and the
generated SDK. Run only trusted fixture code; set the variable to a socket
you explicitly authorize. The devcontainer's existing socket sufficed.

```sh
: "${TEST_ENGINE_SOCKET:?set to the authorized absolute Unix socket path}"
timeout 500 dagger --silent run node test/scripts/run-managed-test-socket-boundary.mjs \
  --test-engine-socket "$TEST_ENGINE_SOCKET"
```

| Matrix | Observation |
|---|---|
| D1 | As `1001:1002`, pytest reached the API. Already-cached `alpine:3.16.3` returned repository digests; the approved index (`b953…`) / amd64 manifest (`3d426…`) references resolved locally to the tagged image ID. Full pins are in the probe. No pull, build, push or registry credentials. |
| D2 — **not qualified** | Create/start, label lookup, inspect, read known stdout/stderr with a bounded `json-file` configuration requested, `none` driver, stop/kill and removal worked. Detached SDK exec returned actual exit codes. On a fresh helper, standard `helper.exec_run(["sh", "-c", "echo safe-test"])` did **not** return before the 18-second deadline. Directly on the same operator socket, the standard call returned `(0, b"safe-test\n")` with SDKs 5.0.3 and 7.1.0. That comparison narrows the failure; it does not identify a specific upstream bug. |
| D3–D4 | Helper had no network; workload used an internal bridge with private IP and no published port. No HTTP request. Archive API round-tripped binary bytes via a shared named local-driver tmpfs. The containers had separate local `/tmp` mounts. |
| D5 | Verified effective UID/GID `65532:65532`, read-only root, zero effective capabilities, no-new-privileges, seccomp and init. Read effective cgroups (0.5 CPU, 64 MiB memory, zero swap, 32 PIDs). A small write to the 1 MiB workspace succeeded; an oversized write failed with ENOSPC. |
| D6 | The test reached the explicit socket; Build, lint and the independent post-lint Verify sibling had neither the projected socket nor its environment variable. Helper/workload did not receive it. A forced post-ping refusal failed its Rush invocation. The fixture removed its labelled resources after success, deliberate failure and cooperative SIGTERM; cleanup also ran after the attached-exec refusal. No engine-wide prune, teardown or cache deletion. |

Expected result **on the tested setup**: `component receipt: true`, then an
overall nonzero exit with `RD_PHASE3_OCI_REFUSED:client-high-level-exec-deadline`.
The receipt never overrides that failure. No private customer suites, live
release or full managed entrypoint were run. Cleanup after SIGKILL/host loss
is not proven. For interrupted probes, inspect only objects matching the
exact run label; do not prune the shared engine.

**Minimal transport regression, without any Docker API:** run
`timeout 100 dagger --silent run node test/scripts/run-managed-test-socket-eof.mjs`.
The [synthetic Unix server](../../test/scripts/run-managed-test-socket-eof.mjs)
sends a fixed marker and ends its write side. The same client gets
`bytes-and-eof` directly and `bytes-without-eof` after 3 seconds via
`withUnixSocket`; the harness exits 1. This reproduces a stream-completion
difference independently of Podman, images, Rush or the client's code.

**Transport diagnosis (2026-12-12 UTC).** Dagger's
[v0.21.12 socket provider](https://github.com/dagger/dagger/blob/v0.21.12/engine/client/socket.go)
calls the shared copy loop without a server-side close notification. When
the host stops sending first, the loop reading the host socket finishes, but
the RPC waits for the opposite direction. A reader waiting for EOF before
closing its own connection therefore stalls. Upstream
[PR #15166](https://github.com/dagger/dagger/pull/15166) signals EOF explicitly
without closing the reverse direction. Both CLI and engine need the fix.

Local A/B: built the unmodified `copy.go` and generated `ssh.pb.go` from
`v0.21.12` and from upstream commit
`6cc2b4e83fa7f64d1788f3d2b6a8df72fa66f245` in a temporary Go module.
Used real bidirectional gRPC over private Unix sockets with the same server
and client call patterns as Dagger. The baseline received the bytes but
timed out waiting for EOF. The fixed transport passed five repetitions,
including sending bytes in the reverse direction **after** receiving EOF.
Using the same explicitly selected Podman socket and the same labelled Alpine
container, standard docker-py 7.1.0 attached exec timed out after 5s through
the baseline and returned exactly `(0, b"safe-test\n")` **3/3** through the
upstream transport. The fixture was removed and its label inventory was empty.
This tests the transport, not a complete patched Dagger CLI/engine or a Rush release.

As of this check, the [latest stable Dagger release](https://github.com/dagger/dagger/releases/latest)
is still v0.21.12; the fix is absent from that tag. The two tested fixed
files also match [v1.0.0-beta.32](https://github.com/dagger/dagger/tree/v1.0.0-beta.32/internal/buildkit/session/sshforward)
byte-for-byte. That source tag is not a qualified upgrade or a reason to
silently switch the project to a beta.

**Full candidate experiment (2026-12-12 UTC, linux/amd64).** Downloaded the
[beta.32 CLI archive](https://dl.dagger.io/dagger/releases/1.0.0-beta.32/dagger_v1.0.0-beta.32_linux_amd64.tar.gz)
and verified SHA256 `ca856b5ef26d4c5e425c4cdc276d7112128022ca327d0442bd3743eec61da021`
against the publisher's checksums. CLI commit `1a5c6d85`; server handshake
`v1.0.0-beta.32+1a5c6d85`; amd64 engine manifest
`registry.dagger.io/engine@sha256:69a81f87f91fcf185f04500a6b3509dd00a5a6d0728c85032ee3edcfd9c380a0`.
Used a new named Dagger engine and empty named state volume, distinct from
the operator's Podman test socket. The installed CLI and project version pins
were unchanged. See the engine cleanup incident below before repeating.

| Candidate test | Result |
|---|---|
| EOF probe, project SDK | Direct and projected socket both returned bytes **and** EOF; exit 0. |
| Full harness, project SDK | Failed in Rush toolchain preparation: the generated client uses `Query.loadContainerFromID`, absent in beta. Never reached pytest. Changing only CLI and engine is **not** a working upgrade. |
| Full harness, matching beta SDK in a temporary fixture copy | Exit 0. Received the full Python SDK receipt including ordinary attached exec with exact stdout and exit code. The missing-input and forced post-ping refusal controls passed; Build/lint/Verify remained unbound. The fixture removed its labelled resources. No changes to the Python workload or the repository's generated SDK. |

To repeat, use a scratch directory with the absolute beta CLI and run from
there (the beta CLI can write a workspace `dagger.lock`). Before invoking
the candidate **even for discovery/help**, export `DAGGER_LEAVE_OLD_ENGINE=true`
and an explicit `DAGGER_ENGINE` in the same shell for **all** CLI processes.
Prefer a disposable runner if existing Dagger state must be preserved. For provisioning,
use `DAGGER_ENGINE=image+docker://IMAGE?container=UNIQUE&volume=UNIQUE-state&cleanup=false`
with the digest above and unused names. After provisioning, set
`DAGGER_ENGINE=container+docker://UNIQUE` and
`RD_PHASE3_EXPECT_ENGINE=v1.0.0-beta.32+1a5c6d85`. Invoke the two harness
commands above using absolute paths and that CLI. For the third row, copy
the fixture's project inputs to scratch, compile the TypeScript SDK from
`sdk/typescript` at commit `1a5c6d85e7e7eb6382409757a74da0d6b9db3cd3`
with its frozen Yarn lockfile (`tsc -p tsconfig.json --noCheck` is sufficient
for this runtime experiment), and have the copy's `sdk/core.js` re-export
its compiled `dist/src/index.js`. Keep the harness and Python probe unchanged.
Afterward remove only the candidate engine and its verified state volume.

**Local cleanup incident:** the two qualification runs used the explicitly
named engine, but an auxiliary beta CLI invocation outside that environment
also provisioned a default-named beta engine. Runtime events recorded its
startup followed by removal of the existing v0.21.12 container; the old
anonymous state volume was absent. The intended engine and this second beta
engine were removed with their test volumes. The original CLI and stable
image were used to recreate the v0.21.12 service with a fresh volume; the
engine handshake returned v0.21.12. **The previous engine cache was not
recovered.** Scoping `cleanup=false` to the provisioning URL alone is not a
guard for unrelated CLI invocations.

**Decision at the time of the standalone spike:** prefer a stable 0.21.x backport compatible with
the project's SDK. Alternatively, separately approve and qualify a v1 SDK
and engine migration. Repeat EOF and the entire OCI harness with the intended
supported CLI, engine and project SDK before closing the unchecked gate.
The experimental pass establishes feasibility, not compatibility of the
released module or acceptance of the client's private suites.

- [x] Prove service DNS and usable connections from the selected Rush image
  as `1001:1002`. Show PG 17 initialization creates four independent
  non-superuser roles/databases; connect with each designated URL and show
  that *that login* can read/write its DB but not peers' protected data.
  Exercise creation and removal of a temporary DB by a role granted `CREATEDB`.
  Demonstrate Redis 7 read/write on logical DB 15. Check from the same
  selected test invocation, not four package-scoped environments.
  Prove the bounded probe observes the running service (not a fresh
  container's localhost); an open port with a failing application probe
  must not pass. Check Redis UID/config ownership, failed initialization,
  timeout, cancellation and two concurrent runs.
  Keep the database-specific provisioning in fixtures/repository setup.
- [x] Before wiring product code, qualify an explicitly supplied socket in
  the selected Rush test under the configured non-root UID/GID. Record the
  observed engine version, platform, pinned image and whether it was already
  cached or staged for this run. With the actual Python SDK, prove D1 (tag **and** local repository
  digest), D4/D5 (volume sharing, quota and effective limits). Include the
  missing-input local refusal described in Phase 6 as a prototype control;
  it does not count as a positive run of this gate.
- [x] Complete [D1–D6](#docker-engine-acceptance-matrix) on the explicit endpoint
  for the integrated beta candidate (not the stable release).
  Prove that the actual Rush test can use the provided connection but adjacent
  stages receive no mounted socket or test `DOCKER_HOST`, with the endpoint
  still alive. Exercise fixture-scoped resources and cleanup; retain strict
  digest, security and resource-limit checks. Do not inherit host credentials
  or add generic privileged exec; no daemon-wide prune. If a capability fails,
  **stop before product integration**, record the failed row and escalate
  backend/scope for review. Do not fall back to the host daemon, drop the row
  or pass an engine-less profile off as full client support. A partial release
  requires explicit scope approval.
- [x] Prove a one-shot test branch from the post-lint container: sync/evaluate
  the test gate then continue from a clean branch, not the service-bound
  container. Check actual SDK support; do not assume there is an unbind API.
  Verify that shared writable mounts (including caches) cannot carry private
  test files to subsequent phases. If isolation is not demonstrable, redesign.
- [x] Prototype private failure collection while preserving the original Rush
  exit status. Inspect the pinned Rush operation log behavior with concurrent
  failures; distinguish separate stdout/stderr from combined output. Record
  a faithful supported format, including missing/truncated cases. If Rush
  doesn't expose both streams, don't relabel combined output or advertise
  per-stream support; agree on the alternative before shipping.

### Independent local controls — service and workspace evidence

**Integrated-pair recheck (2026-12-13 UTC):** A clean worktree at
`88c8e865c90d3211f14fbeadc7f96fbdff651022` used the pinned beta.32 CLI,
engine `v1.0.0-beta.32+1a5c6d85` and the repository's own SDK. With the
named-engine safeguards above, run these from the worktree root:

```bash
dagger -M --silent run node test/scripts/run-managed-test-socket-eof.mjs
dagger -M --silent run node test/scripts/run-managed-test-socket-boundary.mjs \
  --test-engine-socket /absolute/operator-supplied.sock
```

The EOF control returned bytes and end-of-stream on both paths. The selected
non-root Rush test obtained the full Python Docker SDK receipt, including
attached exec, from the explicit Linux/amd64 rootless Podman 6.3.0-dev API
with the pinned Alpine fixture already cached. Missing socket and forced
post-ping failure were refused; build/lint/verify had no socket or test
`DOCKER_HOST`. The source fingerprint did not change. This qualifies the
prototype's D1–D6 on this pair, not the client's private suites, isolation of
the supplied daemon, or the as-yet unimplemented managed entrypoint.

From the module checkout, run on the pinned Dagger pair and Node 24:

```sh
timeout 500 dagger --silent run node test/scripts/run-managed-rush-test-services-controls.mjs
```

The [experiment](../../test/scripts/run-managed-rush-test-services-controls.mjs)
uses the original toolchain and lifecycle planner, a disposable three-project
fixture (two selected roots and a dependency), and a [project-side
probe](../../test/scripts/lib/managed-test-services-probe.cjs). No module API,
credential provider, private log export, registry write or nested Docker.
Each concurrent run owns its services and issues **one** selected Rush test;
one probe uses all four URLs. This is not the client's four private suites
or an implementation of the proposed YAML.

| Observation on CLI/engine v0.21.12, Rush 5.160.0 | Consequence |
|---|---|
| Two simultaneous runs under `1001:1002`: four distinct non-superuser logins each read/wrote their own PG 17 DB; four cyclic peer-login controls were denied CONNECT. Only the execution role had CREATEDB and created/dropped a temporary database. Authenticated Redis 7 wrote/read DB 15; the key was absent from DB 0. | The shared invocation works for these fixture inputs without per-package execution. Redis ran as the image's redis account and required a config owned by that UID with mode 0600. |
| On a live Redis service a probe saw PONG and deliberately exited 37; start refused. A broken PG init script refused with exit 41. A separate slow healthy probe (`sleep 4; exit 0`) **started** despite Docker healthcheck timeout 1s; explicit in-probe `timeout 1 sleep 9` refused with 124. A secret injected into Redis via `withSecretVariable` was absent from the healthcheck process, but its private config file was readable there. | Do not equate an open port with readiness or rely on healthcheck timeout metadata alone. Keep a real overall deadline in the future executor (including image/start/teardown delays), use the service-private credential source and never print probe output. |
| Cooperatively cancelled one active Redis lease; its finally block stopped it. A fresh client (no service binding that could restart it) reached the endpoint before cancellation and could not reach it afterwards. A concurrently owned peer still answered PONG. | Normal cancellation is demonstrable. This does not qualify abrupt session loss, reaping after host failure or nested Docker cleanup. |
| Test exec evaluated on a post-lint sibling after removing the synthetic Build projection and replacing the writable cache mount with a private temporary mount. Test wrote into checkout, HOME, /tmp and cache. Verify ran from the original sibling with its original cache: marker files were absent, as were the test URLs in its environment; host checkout fingerprint unchanged. | Use a separate evaluated branch, not an unbind operation. This proves the controlled fixture; it is not a generic scrubber for arbitrary Build outputs or arbitrary caller environments. |
| Two failing Rush operations emitted distinct synthetic stdout/stderr markers. Each package had a combined operation log and a stderr-only log, **no stdout-only log** carrying the marker. Rush returned 1 for the failed invocation (children exited 23). | Phase 3's diagnostic format is **combined + stderr**, not separate stdout/stderr. The bounded controls below qualify the prototype, not private log delivery in production. |

### Phase 3 diagnostic format — missing and truncated files

Run just the log experiment, without provisioning PostgreSQL, Redis or Docker:

```sh
timeout 500 dagger --silent run node test/scripts/run-managed-rush-test-services-controls.mjs --logs-only
```

In the failed test container the [log control](../../test/scripts/lib/managed-test-log-controls.cjs)
locates both expected text logs for each fixture package, verifies their stream
markers, then exercises ten cases on **private copies**. The second failed
package stays intact while the first has either file, both, or neither; cases
also combine a missing stream with an oversized sibling. Empty, one byte
below the cap, exactly at it and one byte over are distinguished. The
4096-byte cap is a fixture limit, not a proposed production default.

| Per-stream result | Meaning |
|---|---|
| `missing` | No file at the expected path. No payload; do not substitute the combined log for stderr or a different package's log. |
| `complete` | Present, 0 to 4096 bytes inclusive. Retain the exact source bytes, including an empty buffer for a present empty file. |
| `truncated` | The reader found a 4097th byte. Retain exactly the first 4096 bytes without text decoding. This reports **collector-side** truncation; it cannot detect bytes never written by the producer. |

On the pinned engine the wrapper preserved Rush's exit **1**; successful
collection did not make the test pass. The local harness succeeds only after
checking that failure, a fixed success receipt, empty diagnostic stderr, and
an unchanged host fixture. No raw log is exported. Path hardening for arbitrary
repositories, private transport, total budgets/retention and audit of actual
CI/engine traces remain Phase 5 work.

## Phase 4 — Implement metadata and service orchestration

**Model: GPT-6.2 Sol, high reasoning**, using the approved contract only.

- [x] Add types, paths, strict parser, root schema, fixtures, and link the
  contract into [metadata validation](../../src/metadata/metadata-contract.ts)
  and its [tests](../../test/metadata-contract.test.ts). Split pure validation
  and plan generation from Dagger side effects. Add table-driven controls
  for all Phase 2 errors; static validation must not provision anything.
- [x] Introduce the opt-in at the managed combined entrypoint; factor a
  test-step executor rather than globally editing shared Rush commands.
  Preserve input plan, exact `--to` arguments, DAG, parallelism, dependency
  builds, install count, build/lint/test/verify order, existing provider
  checks, and manifest version. Enforce the caller permission before Build.
  One enabled run must not become two calls
  to `rush test`. No project-name conditions or backend-specific CI secrets.
- [x] Start only selected resources after lint and before test. Provision
  using pinned images, bounded readiness/teardown, per-invocation identity
  and nonpersistent private state. Separate setup-only secrets/inputs from
  app bindings and test credentials. Preserve allowed tool paths and
  `run_as`. Discard the test branch on success or failure; release only
  resources owned by this invocation, including after partial startup,
  test failure and cancellation. Account for engine/session shutdown; don't
  rely solely on a successful command returning or mask the original failure.
- [x] Wire only the Phase 3 qualified supplied-engine transport. Require
  the explicit capability in preflight; reject missing input before Build.
  If readiness or verification of the supplier's preloaded image fails,
  fail the test gate: no degraded run without `DOCKER_HOST`, implicit pull
  or framework-created replacement. Keep test-only bindings on the
  evaluated test branch in both provider modes. Repository-owned test
  checks may fail that single Rush invocation; core must not parse pytest
  output or hardcode suite names.
- [x] Check both layers of caching: Dagger must not deduplicate two service
  instances or reuse an earlier test result; Rush incremental/build cache
  must not silently skip required live-bound tests. Use supported Rush
  controls or validate an explicit repository precondition. Do not disable
  unrelated caching globally. Prove this with two identical simultaneous
  selections and a warm repeat that changes from pass to fail.

### Phase 4 local qualification

The [implementation](../../src/test-services/execute.ts) and
[complete profile](../../test/fixtures/managed-test-services/rush.yaml) are on
the feature branch, not in a release. The maintained CLI and engine for this
check are the matching beta.32 pair. Use the existing named candidate-engine
guard; run from the project root as a non-root maintainer.

- `npm run typecheck` and `env -u OCI_V081_MATRIX_TEMP_ROOT npm test`:
  533 passed, zero failures or skips. This count is the framework suite, not
  the customer's pytest suite. The [metadata controls](../../test/managed-test-services.test.ts)
  also exercise unsafe paths, secret ownership, authorization, Rush cache
  prerequisites and late or unconfirmed service cleanup.
- `node test/scripts/run-rush-consumer-engine.mjs smoke`: the no-profile
  consumer kept its existing execution identity and artifact contract.
- [Public entrypoint controls](../../test/scripts/run-managed-profile-engine.mjs):
  one matched profile without permission or without its required socket
  was refused. Two identical concurrent selections made two distinct live
  test observations; changing the test dependency's response made the warm
  repeat fail without export. The Redis service is real; the observation
  socket in this harness is synthetic, not an OCI conformance claim.
- Killing the active CLI process after observing its Redis process removed
  that process without a Package export. With two services, a failing
  second readiness probe left neither Redis process running and did not
  reach Rush test or export. Neither the probe's marker nor the malformed
  YAML marker appeared in captured plain verbose CLI output. This is not a
  qualification of the Phase 5 private sink or of third-party telemetry.
- `bash test/scripts/regenerate-module.sh --check` passed against the pinned
  SDK; the public optional arguments and generated dispatch agree.
- The [real endpoint smoke](../../test/scripts/run-managed-profile-real.mjs)
  (`node test/scripts/run-managed-profile-real.mjs --test-engine-socket /absolute/path/to/operator.sock`)
  passed at implementation commit `4dd930e`. Through the public managed
  method it checked UID 1001, TCP connectivity for all four PostgreSQL
  bindings, authenticated Redis DB 15, and Docker API ping and local Alpine
  tag/digest identity. It exported the single planned artifact for the
  requested revision. No implicit socket, image pull through the supplied
  endpoint, publication or signing. This smoke does not substitute for the
  full 11-root, authenticated SQL, two-suite or live-provider acceptance.
- Opt-in currently requires a non-incremental Rush bulk `test` command.
  Selection, dependencies, parallelism and the single Rush invocation remain
  the repository's. Only the test branch disables the Rush build cache.

## Phase 5 — Private diagnostics without publication or leakage

**Model: GPT-6.2 Astra, high reasoning.** Deliverable: independent review
of failure paths, not just a successful log download.

- [x] On opted-in test failure return a fixed safe stage/reason plus safe
  package/operation identifiers where known. Capture inside the test
  boundary *before* Rush/Dagger/CI can print raw output; preserve failure
  for setup errors, signals, output limits, absent logs and sink failures.
  No arbitrary command lines, URLs, source contents or raw streams in public
  progress/errors, return JSON or shared CI artifacts.
- [x] Make raw diagnostic recovery optional, explicitly operator-authorized
  and **private**. A failed Dagger Directory call cannot export a successful
  handoff. Follow relevant [private evidence tests](../../test/private-scan-evidence.test.ts)
  for isolation, but don't overload scanner evidence, reuse its socket, give
  services a host filesystem, or change its refusal rules. Specify transport,
  per-run location outside checkout, access, retention/deletion, and behavior
  without a sink. If adding a public socket/launcher input, limit it to the
  supported operation, append optional parameters, document and test it.
- [x] Normalize package names including scoped packages, reject traversal,
  link tricks and overwrites. Impose byte/file/time caps and explicit
  truncation, owner-only directories/files (0700/0600 where applicable).
  Pin association to run, package and stream (or documented combined log).
  Exercise multiple failing packages, failed dependency, no logs and partial
  writes. Never auto-upload raw logs; even private output can contain private
  source or test data. Redaction alone is not an isolation boundary.
- [x] Use unique synthetic canaries for test credentials, private output,
  and deploy/provider/signing values. Assert absence from public CLI/engine
  traces (including failure), downstream processes, checkout, writable
  caches, manifests, exported bundle, and actual published OCI config and
  layers; release canaries are never readable by project tests/services.
  Check isolation with a test that writes to workspace, home and a cache.
  Document trust assumptions: no claim to prevent intentional exfiltration
  by arbitrary project code that was explicitly given a credential.

### Phase 5 evidence and failure-path review

The [operator guide](../../docs/private-test-diagnostics.md) describes the
separate socket, receipt format, limits, retention and threat model.
The [local engine control](../../test/scripts/run-private-test-diagnostics.mjs)
uses synthetic secrets and real Rush 5.160.0 on the beta.32 CLI/engine pair.
Run `node test/scripts/run-private-test-diagnostics.mjs` with the named
candidate engine selected. No external registry account or client source
is used.

All six public-method controls and the independent registry readback passed
with the code in `3257e7e`. Canary checks covered captured verbose CLI output
and the named engine's log after each invocation, the unchanged consumer
checkout, Verify's workspace/HOME/cache, the exported directory, manifest
and decompressed published layers and config. Unchanged third-party telemetry
backends were not inspected. TypeScript, pinned module regeneration and
the clean-archive Dagger self-check passed; the standard suite reported
536 passes, zero failures or skips.

| Failure path reviewed | Evidence and consequence |
| --- | --- |
| Project stdout/stderr, signal, noisy or unrecognized output | Child pipes are drained without forwarding them; only known inventory indexes cross the wrapper. Missing headers do not turn failure into success. Two real parallel failures produced separate combined/stderr receipts. A failing dependency was identified instead of blaming its blocked consumers. |
| Invalid source or destination | [Local controls](../../test/test-diagnostics.test.ts) exercise scoped names, absent and stale streams, exact byte limits, ancestor/final links, hardlinks, invalid scope, interrupted transfer, conflicting files and replay. No unvalidated name is used as a host filename. |
| Absent, wrong or refusing receiver | The optional socket is not mounted into tests or services. A reused engine capability is rejected before any project test. No sink preserves the primary refusal. A dedicated receiver returning HTTP 500 received the request once; the primary package failure and secondary diagnostics refusal were both visible, with no Package export. |
| Green test | No diagnostic receipt is produced. Verify resumes from the post-lint sibling. The positive control inspects the exported workspace and planned manifest; a separate test-only publisher builds its Dockerfile into a disposable, loopback-only registry and independently reads the exact manifest, config and layers by digest. This is a byte-leakage check, not qualification of the live release provider or signatures. |

During qualification a direct Dagger stderr redirect to `/dev/null` on
the non-root test command did not preserve the working execution path on
this pair. Suppression stays inside the trusted stream reader. A collector
exit code alone is not a receipt: require both success and a matching
acknowledgement of the exact request digest. Session loss can preclude
private recovery; it never grants release permission.

## Phase 6 — End-to-end acceptance and regression matrix

**Model: GPT-6.2 Sol, high reasoning.** Supply maintainers with a local
script and safe summary so they don't need a 20-minute hosted run to debug.

- [x] Provide a deterministic public fixture with 11 selected managed
  targets plus a dependency and an unselected control. Four test packages
  do real SQL reads/writes through their designated fixture URLs in **one**
  selected Rush test environment; exercise Redis DB 15 and the complete
  [engine matrix](#docker-engine-acceptance-matrix). Project-side probes verify service
  access and identity during test, and no test env/service access during
  install/build/lint/verify/package. Confirm each expected test actually ran;
  never count skip-on-missing-service as success or fabricate the client's
  private operation/test totals.
- [x] Implement R3's two-suite full-plan coordinator and a legitimate
  partial-plan control. Parse fresh per-suite results privately inside the
  test boundary, not after publication. For the full selection require both
  expected suites, nonempty execution, no failures/errors and **zero skips
  per suite**. Missing, deselected, skipped-at-collection, stale or unreadable
  results are not a pass.
  Keep raw reports private; export only safe counts/status in acceptance evidence.
- [x] Negative control: after successful setup make the engine unreachable
  **to the fixture tests**. Demonstrate that pytest's ordinary skip behavior
  cannot make Rush succeed even if pytest exits zero. Observe the failed test
  gate in provider-off and live modes: no successful manifest export, no
  Package/publish/sign actions. A readiness failure alone does not test this
  case. Also prove a missing mandatory suite cannot pass.
- [x] **Local CLI prerequisite refusal (no disposable runner needed).** In
  the alpha's local-checkout configuration, keep the ordinary ambient
  `DOCKER_HOST` so the Dagger CLI can reach its own infrastructure. Select
  an OCI test profile with otherwise valid inputs. Use the same candidate,
  fixture, SHA and fresh export directory as the positive example below,
  but **do not require, supply or auto-discover a test socket**:

  ```sh
  dagger -m "$MODULE" call build-and-package-deploy-targets \
    --repo=. --ci-plan-file=ci/managed-plan.json --git-sha="$GIT_SHA" \
    --allow-test-services=true --application-image-provider=off --dry-run=true \
    export --path="$OUT/refused"
  ```

  Expect the fixed
  prerequisite message, nonzero exit, no Rush install/Build/test, no PG/Redis
  startup, no manifest/export/publish/sign. Assert the test adapter never
  connects to any default socket (use a recording stub in adapter tests;
  do not hand the actual shared socket to pytest). Repeat without an OCI
  requirement: authorized PG/Redis-only still works, no opt-in/disjoint
  selection retains legacy behavior. Repeat the refusal with otherwise
  valid fixture live-provider inputs so provider validation cannot mask it.
- [x] Run the following from the clean **consumer fixture** on the pinned
  engine. `MODULE` is an absolute candidate checkout initially, then the
  exact remote module ref. The plan selects the 11 fixture roots; keep
  credentials and private exports outside the source tree. This proposed
  post-implementation invocation is for the reviewed synthetic checkout on
  a trusted runner, not for untrusted PR commands. The operator must explicitly
  choose an endpoint appropriate for this checkout, have the pinned image
  available and supply the socket path to the invoker. This variable is
  used by the example shell only; the module must not read it implicitly:

  ```sh
  set -eu
  : "${MODULE:?set candidate module path or immutable ref}"
  : "${TEST_ENGINE_SOCKET:?explicitly supply the chosen test socket}"
  GIT_SHA="$(git rev-parse HEAD)"
  OUT="$(mktemp -d)"
  dagger -m "$MODULE" call validate-metadata-contract --repo=.
  dagger -m "$MODULE" call build-and-package-deploy-targets \
    --repo=. --ci-plan-file=ci/managed-plan.json --git-sha="$GIT_SHA" \
    --allow-test-services=true --test-engine-socket="$TEST_ENGINE_SOCKET" \
    --application-image-provider=off --dry-run=true \
    export --path="$OUT/planned"
  ```

  Parse the v2 manifest using existing verifiers: assert target identities,
  exact source SHA and planned OCI entries (no live reference/digest), not
  just exit 0 or a count. No push, scan/sign, deploy, real release credentials
  or private sink required. Run unchanged v0.12.0 fixtures without opt-in.
- [x] Live positive: local isolated registry and fixture-only signing
  identity; build/test succeeds before Package, then independently retrieve
  published bytes by digest and verify the usual signature/SPDX/SLSA. Live
  negative: force a test failure **with otherwise valid publication inputs**;
  externally observe zero new publication/signing actions, no planned/success
  handoff, no Verify/Deploy, private recovery only if requested. Repeat
  failure in provider-off mode. An invalid provider config failing earlier
  is not evidence that the test gate worked.
- [x] Cover empty/unrelated selections; two runs with identical aliases;
  readiness/setup/test/diagnostic/teardown failures and bounded cancellation;
  warm caches; legacy and v2 toolchain identities; no services/sockets in
  sibling entrypoints in the scope table. Verify teardown outside the fixture
  after failure and on success, without deleting another run's resources.
- [x] Run `npm run typecheck`, `env -u OCI_V081_MATRIX_TEMP_ROOT npm test`,
  and `npm run self-check:clean` **on committed HEAD** (the last archives
  HEAD). Use the existing frozen Yarn install if dependencies are needed.
  On untrusted PRs test validation and refusal without a grant; never give
  checkout-controlled code a service-enabled runner. Run the enabled,
  bounded real-engine smoke only on an isolated trusted runner after review
  of the exact candidate and invoking workflow. Reserve expensive
  private-registry/signing checks for the established acceptance workflow.
  Record a safely shareable result and elapsed time, not raw test logs.

### Phase 6 local evidence (2026-12-13 UTC)

Use the [maintainer fixture](../../test/fixtures/managed-test-acceptance/README.md)
on the pinned beta.32 CLI/engine pair. The consumer is generated from
versioned synthetic inputs and committed before each invocation. The
operator explicitly supplies the Unix socket. Nothing in this check relies
on the client's source, credentials, or private test totals.

- Provider-off: matched prerequisite refused before Rush (6 s); full plan
  passed (95 s); partial OCI selection passed (132 s); a warm repeat of the
  full plan passed again (100 s). The full plan checked exact artifact
  identities and source revision, four authenticated PostgreSQL clients
  exchanging SQL with owner/role checks, authenticated Redis DB 15 with a
  DB 0 control, and two fresh OCI reports (one passing test per suite, zero
  skips). Its twelve fresh project receipts include the dependency; an
  unselected project is rejected if it appears. The OCI tests reuse the
  D1–D6 probe, including attached exec and cooperative failure/cleanup.
  The coordinator refused exit-zero skipped reports (89 s) and a missing
  mandatory report (68 s), with no Package export.
- Live: missing socket with fixture provider values refused before Build
  (21 s). In the post-readiness fault both pytest processes skipped and
  returned zero. The coordinator failed Rush (140 s), with no export or
  Package and with empty authenticated registry inventory. Neither raw
  stdout nor private JUnit evidence is written to the public result.
- Live positive: the same private provider successfully published four
  selected images (364 s; the coordinator still required all twelve test
  operations). An independent TLS client checked each manifest, config and
  layer by digest, and Cosign independently verified the signature and both
  attestations against the generated key and local evidence predicates.
  The isolated live lane took 556 s including registry/key setup.
- The authorized PG/Redis-only variant ran without an OCI socket (86 s).
  The disjoint selection passed without opt-in (47 s). The first matrix
  run's empty-plan assertion expected v2 incorrectly; the existing empty
  manifest has no version field and contains zero artifacts. The focused
  follow-up passed that assertion and standalone Package (6 s each),
  standalone Build (65 s), and repeated PG/Redis-only (74 s) and disjoint
  (59 s). The focused lane completed in 217 s.
- After successful and controlled failed runs, external Docker API queries
  check only the generated run label; the candidate Dagger engine process
  inventory checks for residual PostgreSQL/Redis. No engine-wide prune.
- The legacy consumer harness passed v2 fresh/existing identities, preserved
  the v1 root test refusal, and passed the unmanaged-toolchain fallback.
  TypeScript and the standard suite passed (536, zero skips); clean-archive
  self-check passed on committed `7764e3e`. The standard suite (536,
  zero skips), typecheck, and clean archive all passed again on
  `df6cb80` with the standalone Build control.
- Remote module: after the approved feature-branch push, the same smoke
  passed against
  `github.com/BootstrapLaboratory/rush-delivery@99f215404e50e08263043a644832d5c574387a36`
  on a fresh pinned beta.32 engine. The clean synthetic consumer
  (`bb45f4ca9287f57da9856f502ddde4133373bcd1`) passed metadata validation,
  refused the missing socket before Build (5 s), and produced the exact
  11 planned v2 artifacts with the expected consumer SHA (91 s). The smoke
  took 114 s overall, including checkout validation and cleanup. This
  verifies Git-hosted module loading and provider-off execution; the
  separate live registry check above used the local module. No image
  publication, signing, or deployment was requested in the remote smoke.
- Profile activation has one call site in the managed combined method.
  Standalone Build/Package were executed as sibling controls; other sibling
  paths were inspected for capability wiring, not all run with a profile
  fixture. The existing diagnostic harness covers receiver failures, and
  the lifecycle regressions cover unconfirmed/late cleanup without
  replacing the primary failure.
- The [engine regression harness](../../test/scripts/run-managed-profile-engine.mjs)
  passed again on its own clean candidate engine: identical concurrent
  aliases, warm refusal, forced CLI loss, partial startup/readiness failure,
  bounded external process reap, and malformed metadata with no marker in
  public progress. The cleanup observation is bounded, not an engine-wide
  prune or a promise of synchronous reaping at the CLI exit boundary.

## Phase 7 — Documentation, compatibility and independent review

**Model: GPT-6.2 Sol, high reasoning** for docs; **GPT-6.2 Astra, high
reasoning, fresh reviewer** for implementation/security sign-off.

- [x] Follow [versioned docs procedure](../../docs/development.md): freeze the
  latest released docs/sidebar **before editing root docs**. Preserve prior
  versioned schemas, launcher checksums and docs. Confirm minor version,
  create the new schema snapshot/IDs, update exact refs/defaults, launcher
  checksums if applicable and both sites per [v0.12.0 precedent](2026-12-11-1026_SUPPORT_UNPRIVILEGED_RUSH_PROJECT_EXECUTION.md).
  No incidental Rush, Dagger or unrelated dependency upgrade.
- [x] Deliver one runnable start-to-finish tutorial from clean checkout and
  a production guide: metadata, PG role/DB initialization, Redis, service
  readiness, approved OCI capabilities/limits, provider-off selection,
  failure/recovery, safe log disposal, cancellation, trusted vs untrusted
  CI, live verification, compatibility and rollback. State precisely who
  sees each credential; where package tests may put public verification
  outputs; where raw diagnostics must never go. Keep unchanged repositories
  free of new requirements. For rollback revert opt-in/config and pins
  together. Explain shared URLs versus per-login DB permissions, and show
  how to check both sandbox suites actually ran with zero skips. Claim only
  engine operations and runner prerequisites proven in Phases 3 and 6.
  Cover local CLI and CI supply/cleanup ownership, and show the expected
  refusal when nothing is explicitly supplied, even where an ambient socket
  exists. Explain the scope and limits of passing an endpoint (no daemon
  classification, API filtering or daemon-level isolation); include the
  separate operator checklist for clients requiring an exclusive engine.
  Do not prescribe a VM, nested daemon or a CI vendor.
- [x] Check examples/schema/links using [documentation tests](../../test/documentation-contract.test.ts),
  `npm run site:check`, `npm run site:build` and `npm run site:docusaurus:check`.
  Actually execute tutorial commands on the proposed candidate, including
  a failure. Compare against v0.12.0 on clean non-opt-in fixtures. Independent
  reviewer checks each invariant against evidence, records findings by
  severity, and rechecks fixes before recommending release.

### Phase 7 evidence and independent review (2026-12-13 UTC)

- Runtime/security fixes: `b7dcb50`. Candidate contracts and guides: `925ca1b`.
  The prior documentation/sidebar freeze at `72ffa27` is unchanged. The v0.12.0
  schema bytes still match the tag. The new snapshot contains all eleven root
  schemas with only versioned IDs changed. The launcher bytes have SHA-256
  `e77b153a020b715e83ee550788af60f596acc7ffb9bbfe5dbcf2a7abdfcca8e8`;
  the versioned checksum is local, **not** proof of an uploaded asset.
- [Tutorial](../../docs/tutorial/managed-test-services.md),
  [operator guide](../../docs/managed-test-services.md) and
  [upgrade and rollback](../../docs/upgrade-v0.13.0.md) are in both site trees.
- Fresh independent implementation/security review, including a recheck:

  | Severity | Finding | Disposition |
  | --- | --- | --- |
  | High | A selected Build projection could supply the test endpoint or invocation ID outside the test step. | Check declared projection and protected names before resolving Build env when a profile is active. Unit and real combined-method negatives include map outputs for endpoint, invocation ID and test URL. No check on the legacy path. |
  | Medium | Equivalent local preload tags could require contradictory pins. | Reject duplicates after expanding official-image shorthand; regression covers short, library and fully qualified spellings. |
  | Medium | An acceptance debug path could print matching text from a private receipt; parser or assertion details could reach stderr. | Removed debug replay. Only internally constructed scenario/stage diagnostics can expand the public refusal; unexpected errors get a fixed message. |
  | Low | Workload/helper no-socket assertion checked the prototype path but not the managed path. | The probe now checks both, including `/run/rush-delivery-test-engine.sock`. |

  The reviewer checked the fixes and found no remaining security blocker to
  **qualification**. This is not authorization to release.
- Compatibility control: the same clean, non-opt-in synthetic managed consumer at
  `ce52fe52670b47fa5cc30c1b6ff0db13c5eebc12` ran the actual provider-off combined
  method using the tagged v0.12.0 module/CLI+engine v0.21.12 and the local
  candidate/pinned beta pair. Both left the checkout clean and exported
  **byte-identical** planned manifests for the consumer SHA. This is not a claim
  that runtime pins or lock preparation are interchangeable.
- Provider-off tutorial matrix: all 11 scenarios passed (691 s), including the
  full/warm Rush selection, skip with zero pytest exit status, missing suite,
  disjoint/empty plans, PG/Redis-only, and standalone controls. Separately, on
  committed candidate `925ca1b` the tutorial's direct Bash block ran verbatim
  on clean consumer `607f2220edc2fa69b4b7e437085f3500ddae8c99`: metadata
  validation, explicitly granted real Unix API, both mandatory suites, and
  `jq` validation of the 11 planned artifacts against the plan and consumer
  SHA. Omitting just the grant for the socket failed without an export.
- The public-method engine regression passed: unauthorized/missing socket,
  three projection refusals, concurrent and warm tests, CLI loss and bounded
  service reap, partial startup and invalid YAML with no private canary in
  progress. The two job-local Dagger engines and their state volumes were
  disposable; no prune, modification or deletion of the supplied test engine.
- Final candidate: `npm run typecheck`, `npm test` (539 passed, zero skips),
  `npm run site:check`, `npm run site:build` and `npm run site:docusaurus:check`
  passed. Run commands that regenerate the same docs tree **sequentially**:
  a concurrent pretest/site run raced on generated files; both passed when
  repeated serially. Phase 7 did not run hosted jobs, push, tag or publish.

## Phase 8 — Qualification, publication and English client handoff

**Model: GPT-6.2 Sol, high reasoning**, under release-owner authorization.

- [x] On final metadata-bearing SHA run normal CI, clean self-check, new
  test-services gates, existing [consumer smoke](../../.github/workflows/release-smoke.yml)
  (`target_ref=expected_commit=<full SHA>`, `verify_release_asset=false`)
  and [OCI acceptance](../../.github/workflows/oci-acceptance.yml). Check every
  job, actual registry cleanup and SHA. A local pass cannot replace hosted
  permissions/asset tests; do not start hosted tests until local gates pass.
- [x] With approval merge; qualify the actual `main` SHA if different.
  Create an annotated tag on that SHA, publish the tagged launcher and notes.
  Re-download the public asset, compare tag bytes, checksum manifest and
  release digest, verify Pages/schema bytes, and run post-tag consumer smoke
  using the release tag/expected SHA and `verify_release_asset=true`, including
  the new feature. Do not move a tag or mark release complete before proof.
- [x] Prepare (do not send without authorization) the English client reply:
  exact pins, minimal tested config/tutorial, expected managed manifest,
  validated endpoint capabilities, limits of framework isolation, the client's
  separate CI/operator prerequisites, diagnostics retrieval and
  cleanup, how to rerun their 11 selections and assert both private sandbox
  suites executed with zero skips. Clearly
  distinguish our fixture evidence from their 3,027 tests. Record links,
  SHA, checksum and remaining limitations; move this task to `tasks/completed`
  in a separate task-only change only when every required outcome is met.

### Phase 8 release evidence

- The first candidate `2f3c703` was not merged: its new hosted feature smoke
  exposed a qualification bug. Moby requires a PID column for `docker top`;
  the Podman endpoint used locally also accepted a command-only projection.
  `844bc41` fixes the external cleanup observer and tests malformed/empty
  process tables and surviving services. No product gate was relaxed.
- [PR #18](https://github.com/BootstrapLaboratory/rush-delivery/pull/18):
  [CI](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/49096096934),
  [consumer locks](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/49096091246),
  [11 consumer smoke jobs](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/49096090548)
  and [3 OCI jobs](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/49096302673)
  passed at `844bc41950c16c614b1c31c7e028f03475f63f87`. Local: typecheck,
  540 tests / zero skips, clean archive, missing endpoint and 11 planned
  artifacts. The isolated live run before the observer-only fix also proved
  skip refusal with an empty registry, followed by four verified signed images.
- Owner-approved merge produced `a97c179f054566deeaa63e4af36fbe3be14bbd9d`,
  with the identical Git tree. Requalified that SHA separately:
  [normal CI](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/49097444826),
  local clean archive, [consumer smoke](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/49097464817),
  [OCI acceptance](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/49097464619)
  and [Pages](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/49097444848).
  For both PR and main, compared all eight registered matrix records with
  their cleanup re-inspections: all 12 coordinates absent and zero remaining
  publications. Package-only recovery separately proved both coordinates
  absent; the single-image report recorded passed/completed/succeeded.
- [GitHub Release v0.13.0](https://github.com/BootstrapLaboratory/rush-delivery/releases/tag/v0.13.0):
  annotated tag peels to the merge SHA above. Publicly downloaded launcher
  compared byte-for-byte with the tag and both published SHA-256 values
  (GitHub asset digest and tagged manifest):
  `e77b153a020b715e83ee550788af60f596acc7ffb9bbfe5dbcf2a7abdfcca8e8`.
  The tutorial, operator, upgrade and private diagnostics pages resolved,
  and all eleven published v0.13.0 schema files matched the tag bytes.
- [Post-tag smoke](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/49098394024):
  11/11 jobs passed, dispatched from `v0.13.0` with its exact peeled SHA
  and `verify_release_asset=true`. Coverage included the downloaded launcher
  without host Node and the managed feature smoke loading that tag’s verified
  remote commit. No client repository or private test data was accessed.

### English handoff for the owner to send

Hi team — [Rush Delivery v0.13.0](https://github.com/BootstrapLaboratory/rush-delivery/releases/tag/v0.13.0)
supports disposable services in the managed Build stage’s single selected
`rush test`. Pin the module/launcher to v0.13.0 (commit
`a97c179f054566deeaa63e4af36fbe3be14bbd9d`), CLI to `v1.0.0-beta.32` and
engine to `v1.0.0-beta.32+1a5c6d85`. Follow the
[upgrade and consumer-lock guide](https://bootstraplaboratory.github.io/rush-delivery/docs/upgrade-v0-13-0/)
before moving production pins.

Start with the [runnable tutorial](https://bootstraplaboratory.github.io/rush-delivery/docs/tutorial/managed-test-services/)
and [complete working configuration](https://github.com/BootstrapLaboratory/rush-delivery/tree/v0.13.0/test/fixtures/managed-test-services).
Copy the four files to `.dagger/test-services/`, change the root selectors to
your 11 managed names and adapt the DB permissions to your suites. The
example provisions PostgreSQL 17 with four logins/databases and authenticated
Redis 7 DB 15. All selected test packages share the four application URLs;
the PostgreSQL bootstrap password stays at the service. No profile is
necessary for projects that do not need this feature.

Run the tutorial’s `build-and-package-deploy-targets` command with your
reviewed plan and checkout SHA, `--application-image-provider=off --dry-run=true
--allow-test-services=true` and an explicitly approved
`--test-engine-socket`. Your operator supplies the preloaded, Docker
API-compatible Unix endpoint and is responsible for its isolation, writable
store and teardown including cancellation. The module does not borrow the
host socket or restrict the Docker API. If you require an exclusive engine
per job, confirm this outside the module. Neither a nested daemon nor a VM is
a framework requirement. Do not expose release infrastructure via that socket.

For your full plan, verify a v2 manifest with exactly your 11 requested
artifacts, each planned at your consumer SHA. Inside the same Rush test
invocation, check fresh reports for **both expected sandbox suite IDs**:
positive executed counts, zero skips/errors/failures. An unavailable
engine that pytest treats as a skip must not authorize delivery. Our
public synthetic suites exercised the digest-bound local image, attached
exec, container lifecycle/logging, internal bridge, archive/tmpfs workspace,
non-root read-only restrictions and resource limits. We did **not** run your
private 3,027 tests; rerun those in your environment. For a failed package,
use the optional [private diagnostics receiver](https://bootstraplaboratory.github.io/rush-delivery/docs/private-test-diagnostics/)
before starting the call. Keep its bounded logs out of artifacts and delete
them after investigation. See the [operator guide](https://bootstraplaboratory.github.io/rush-delivery/docs/managed-test-services/)
for stage boundaries, cancellation and live verification. A green plan
is not evidence of publication.
