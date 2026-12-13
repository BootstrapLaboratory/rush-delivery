# Operate service-backed managed Rush tests

Use this when `build-and-package-deploy-targets` must test against disposable services **before** Package. An authorized match runs one ordinary Rush selection after lint, with a writable private branch of the checkout. Verify resumes from **before** the test. A test failure or unconfirmed service cleanup blocks Verify, export, scanning, publication and signing, including in a dry run.

## Declare intent, then grant authority

Start with the [runnable tutorial](tutorial/managed-test-services.md), [complete profile](../test/fixtures/managed-test-services/rush.yaml) and [exact schema](../schemas/v0.13.0/rush-test-services.schema.json). The file is optional. Static metadata validation reads **all** profiles, including unused ones. Use digest-pinned images, real regular setup files below `.dagger/test-services/`, and read-only mounts under `/fixture/` or `/docker-entrypoint-initdb.d/`. Links, ambiguous mounts and invalid metadata are refusals, not a reason to run without the profile.

| Selection | Result |
| --- | --- |
| Absent file, empty selection or no matching managed root | Existing path; no fixture setup or new endpoint requirement. A match only in Rush's transitive dependencies does not count. |
| Exactly one profile matches one or more selected roots | Caller must grant `--allow-test-services=true` to the managed combined method. That single invocation, including its dependencies, shares the profile. |
| Multiple profiles match | Refused before Build; split or change the selection. Profiles are not merged. |
| Matching profile declares `docker_engine` | Also requires typed `--test-engine-socket`. Without it: “The selected test profile requires an explicitly supplied OCI endpoint. No test engine socket was supplied.” No host fallback. |

Standalone Build/Package, package-only OCI, composed `workflow`, Validate, npm release and Deploy do not activate profiles. The composite GitHub Action does not invoke this method. In any CI use a trusted direct CLI step with the same grants as the local tutorial. Provider-off and live use the same test gate.

## Who can see what?

| Boundary | Inputs and outputs |
| --- | --- |
| Install, build, lint | Existing toolchain/identity and normal stage-specific projections. No fixture URLs, bindings, diagnostic socket or test engine. Never store release secrets in source or build output. |
| PostgreSQL / Redis | Each gets only its declared secrets and service mounts. [PG init](../test/fixtures/managed-test-services/init-pg.sh) creates four non-superuser logins/databases and revokes public connect; only the execution role needs `CREATEDB` in this fixture. The bootstrap password stays at PG. The readiness check waits for the final TCP server; the project tests then authenticate and query. [Redis startup](../test/fixtures/managed-test-services/start-cache.sh) uses an owner-only config; the [probe](../test/fixtures/managed-test-services/probe-cache.sh) requires authenticated PONG. A listening port alone is not proof of usability. |
| Single Rush test | Fresh generated application URLs (including Redis DB 15) are shared by **all** selected test processes. Distinct DB permissions are not package-level credential isolation. No Build env passthrough, release inputs, shared writable cache or diagnostic destination. A declared OCI profile gets the explicit socket at its test UID/GID and framework-set `DOCKER_HOST`. |
| Verify and Package | Proceed from evaluated post-lint files only. Even a passing test cannot hand off JUnit, coverage, a test-generated binary or modified checkout. If a public verification result must ship, generate it in Verify from approved non-private inputs. Do not move raw test evidence there. |
| Failure collector | A separate framework helper may send bounded combined/stderr bytes to the explicitly supplied private receiver. Do not put that receiver, its receipt, raw logs or decoded copies in exports, caches, CI artifacts or tickets. Delete private receipts after investigation. |

Do not project a fixture URL name, `DOCKER_HOST` or `RD_TEST_INVOCATION` via selected Build metadata. Repair the conflicting declaration instead of renaming a secret to bypass it. Gate failures expose a stage and, where recognized, failed package names; treat the engine, runtime caches and any private traces as trusted infrastructure.

## Granting the Docker API

For official Docker Hub fixture images use the canonical source spelling
`docker.io/library/<image>:<tag>@sha256:<digest>`; see the working Alpine example.

The CLI provisions **no test daemon**. The operator preloads and retains (or destroys) its store. Before tests, the framework pings the supplied Unix API, checks local tag → pinned repository digest → same image ID and Linux/amd64; it does not pull, build or push fixture images. An unreachable API or wrong local image fails `engine-readiness`. There is no generic TCP/TLS URL field, API filter, or reliable way to classify a socket as exclusive.

The [synthetic conformance suites](../test/scripts/lib/managed-test-oci-probe.py) exercised attached exec output/exit, create/start/list/inspect/log/stop/kill/remove, `none` and internal bridge networking, named size-limited tmpfs, archive copying, and non-root read-only workloads with seccomp, dropped capabilities, no-new-privileges and resource limits. These are **tests of the supplied engine**, not restrictions imposed on arbitrary test code. A test holding the socket can act on anything that daemon exposes. Passing these tests on a trusted rootless Podman endpoint is not a certification of every Docker/Podman backend.

If your policy needs an exclusive engine, the operator must:

1. Provide a job-owned engine **and writable image store**, separated from other jobs, host secrets, registry credentials and release infrastructure. Verify runtime/kernel support for the required networking, cgroups and quota behavior.
2. Preload the reviewed image and prove the requested digest resolves locally. Pass only that Unix socket to the trusted invocation. Verify the pipeline definition as well as the checkout; a caller-supplied SHA or a boolean is not authentication.
3. Destroy the engine and store on success, failure, cancellation or runner loss, and observe destruction outside the test process. An empty inventory is not proof of destruction. For a trusted local run you may instead explicitly accept a shared daemon's authority. Do not use shared release infrastructure for untrusted PRs.

## Evidence and recovery

- **Skipped or absent suites:** Rush Delivery gates on Rush's exit. In project code require a fresh, invocation-specific report for each **expected** suite; verify suite identity, positive executed count and zero failures/errors/skips. Do not discover the expected set by listing reports. For the full selection the [example coordinator](../test/fixtures/managed-test-acceptance/checks.py) depends on both suite producers; partial selections do not owe results from unselected packages. Check these files within the same test step.
- **Startup or readiness failure:** inspect the safe stage, profile selectors, script modes, service image facilities (`/bin/sh`, `timeout` and probe executables), deadlines and local image store. Do not dump URLs, environment or raw logs. Do not retry by weakening readiness or granting the default host socket.
- **Test failure:** use [private diagnostics](private-test-diagnostics.md). Missing/truncated logs or a receiver failure do not make a test pass. Reproduce in a new disposable invocation; don't publish the failed workspace.
- **Cancellation/cleanup:** the module tracks and stops its services. Unconfirmed cleanup after green tests is still failure; a secondary cleanup error does not erase the primary error. After session loss, allow bounded external reaping, inspect fixture-owned resources and let the runner tear down anything it owns. Do not prune other jobs or assume synchronous engine shutdown.
- **Live delivery:** a planned manifest proves neither a registry push nor a signature. Run the named provider only from a trusted checkout. Follow [OCI verification](tutorial/oci-application-images/04-publish-and-inspect.md): retrieve by digest, compare actual manifest/config/layers, verify signature and SPDX/SLSA against the same subject and the expected source revision. Supply publication credentials to the existing Package path, not through project tests or the test daemon. A failed gate is no handoff.
- **Rollback:** revert profile, scripts, grants and dependent test changes together, or exclude the matching managed roots intentionally. Merely removing permission from a matching call is a refusal. To roll back the runtime too, restore module, CLI/engine, launcher/Action, lock and schema pins as a set; see the [upgrade guide](upgrade-v0.13.0.md).
