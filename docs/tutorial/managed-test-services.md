# Run managed Rush tests with PostgreSQL, Redis and an explicit Docker API

Start with the public synthetic consumer, not a production registry. This lab runs the actual managed method, including two Python Docker SDK suites. A green run means the services worked **and** a missing engine was refused. It does not publish an image.

## 1. Prepare a trusted runner

Use a clean checkout of the reviewed Rush Delivery candidate, Bash, Git, Yarn Classic, Node 24 and a non-root Linux/amd64 user. The lab uses the host Docker CLI to provision and clean up its Dagger engine, and `jq` to check the export in step 3. Neither tool is required inside the project test. You need network access for public dependencies and two different capabilities:

- The Dagger CLI needs an operator-approved container transport. Use the private CLI from the [candidate setup](dagger-beta32-locks.md#1-select-the-candidate-pair); do not replace a shared installation.
- The **tests** need an explicitly approved local Unix Docker API socket. Ask the operator for its path. Its local image store must already contain the `alpine:3.16.3` tag and the exact digest in the [profile](../../test/fixtures/managed-test-services/rush.yaml), resolvable by digest. Rush Delivery neither pulls into this store nor creates the engine. A default Docker context, `DOCKER_HOST` or access to the Dagger engine is not this grant.

From the framework root, with the pinned CLI already on PATH and `TEST_ENGINE_SOCKET` set by the operator:

```bash
set -euo pipefail
test "$(id -u)" -ne 0
test -S "${TEST_ENGINE_SOCKET:?Set an explicitly approved test API socket}"
yarn install --frozen-lockfile
LAB=$(mktemp -d)
export DAGGER_LEAVE_OLD_ENGINE=true
export DAGGER_ENGINE="container+docker://rd-beta32-lab-${LAB##*.}"
RUNNER_TEMP="$LAB" bash test/scripts/ci-candidate-engine.sh
test "$(cd "$LAB" && dagger -M --silent -c version)" = 'v1.0.0-beta.32+1a5c6d85'
```

Keep the engine name until cleanup. Run this only for code you trust with the **entire** supplied test API. Do not copy release credentials into the checkout, base image or test engine.

## 2. Run the example and its failure controls

```bash
node test/scripts/run-managed-test-acceptance.mjs --test-engine-socket "$TEST_ENGINE_SOCKET" matrix
```

The [fixture builder](../../test/scripts/lib/managed-acceptance-fixture.mjs) creates a clean Git consumer, a non-root Rush toolchain, eleven managed roots, one dependency and an unselected control. It copies [the profile and three service scripts](../../test/fixtures/managed-test-services) into `.dagger/test-services/` and sets the selectors to the fixture's managed root names. Its [project tests](../../test/fixtures/managed-test-acceptance/checks.py) authenticate to four databases, exercise Redis DB 15, and run two mandatory sandbox suites.

Look for `missing-socket: passed` (the **expected refusal**, no Build or export), then `full-provider-off: passed` (exactly eleven planned artifacts, same consumer SHA, no publication evidence). `partial-oci` checks that the endpoint did not expand the selection. `skip-provider-off` and `missing-suite` must also pass: the harness deliberately gets a successful pytest exit with a skip, then a missing report, and proves both prevent Package. `warm-provider-off` requires fresh tests. A nonzero harness exit means the lab **did not qualify**. No customer test count is asserted.

## 3. Apply it to your checkout

Copy all four [fixture files](../../test/fixtures/managed-test-services) to `.dagger/test-services/`. Change `when_any_managed_root` to exact managed target names from your plan, and map the application URL names to those your tests expect. Review every setup script as executable code. Omit the entire `docker_engine` block and the socket flag if your tests need only SQL/Redis. Keep one non-incremental, non-watch Rush bulk `test` command. The framework cannot detect tests that your own scripts skip.

From the clean **consumer** checkout set `MODULE` to the absolute path of the reviewed framework checkout (in CI: a trusted Git module pinned to its full SHA), `CI_PLAN_FILE` to the actual plan for this checkout, and `OUT` to a new export path **outside** the checkout. Use the consumer's reviewed workspace lock as described in the [runtime guide](../upgrade-dagger-beta32.md).

```bash
SHA=$(git rev-parse HEAD)
dagger -m "$MODULE" call validate-metadata-contract --repo=.
dagger -m "$MODULE" call build-and-package-deploy-targets \
  --repo=. --ci-plan-file="$CI_PLAN_FILE" --git-sha="$SHA" \
  --application-image-provider=off --dry-run=true --allow-test-services=true \
  --test-engine-socket="$TEST_ENGINE_SOCKET" export --path="$OUT"
jq -e --arg sha "$SHA" --slurpfile plan "$CI_PLAN_FILE" '
  .schema_version == "rush-delivery-package-manifest/v2" and
  (.artifacts | keys) == ($plan[0].deploy_targets | unique) and
  all(.artifacts[]; .kind == "oci_image" and .status == "planned" and .source_revision == $sha)
' "$OUT/.dagger/runtime/package-manifest.json"
```

This manifest check is for a nonempty all-OCI selection. Remove **only** the socket flag on a matching OCI plan to see the explicit prerequisite refusal, even if the host Docker CLI works. Never enable the flag on unreviewed PR code. For failed pytest output, opt into a [private receiver](../private-test-diagnostics.md) before the call.

## 4. Finish the lab

After the run (including failures) remove **only the named Dagger engine and its matching state volume you just created**. If bootstrap reported a name collision, those resources are not yours. Do not prune or remove the supplied test engine; its lifecycle belongs to the operator.

```bash
lab_engine="rd-beta32-lab-${LAB##*.}"
docker rm -f "$lab_engine"
docker volume rm "${lab_engine}-state"
```

For CI cancellation, job-owned daemon teardown, live evidence and rollback, use the [production guide](../managed-test-services.md).
