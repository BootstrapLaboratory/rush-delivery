# Canary a consumer lock without publishing

This tutorial uses the public managed OCI example as a disposable consumer. You will initialize its own lock, verify a fresh checkout, compare direct and bounded imports, and prove that CI must refuse a changed lock. Nothing below needs registry, signing or deploy credentials. See the [upgrade and rollback guide](../upgrade-dagger-beta32.md) before testing a real repository.

## 1. Select the candidate pair

Use Bash on Linux/amd64, Git, Node 24, a **trusted** checkout of the candidate, and an operator-approved engine transport. From the framework root:

```bash
set -euo pipefail
RD=$(pwd -P)
FRAMEWORK_SHA=$(git rev-parse HEAD)
LAB=$(mktemp -d)
export DAGGER_LEAVE_OLD_ENGINE=true
export DAGGER_ENGINE="container+docker://rd-beta32-canary-${LAB##*.}"
```

Install the checksum-pinned CLI on your private PATH and provision this fresh engine as in the [qualification workflow](../../.github/workflows/beta32-locks.yml); on a fresh isolated runner with the pinned CLI installed, run `RUNNER_TEMP="$LAB" bash "$RD/test/scripts/ci-candidate-engine.sh"`. Do not reuse a shared engine or state volume, do not run plain beta CLI commands before setting the safeguards, and do not forward the runner’s Docker socket to project code. Verify the pair before proceeding:

```bash
dagger version
test "$(cd "$LAB" && dagger -M --silent -c version)" = 'v1.0.0-beta.32+1a5c6d85'
mkdir "$LAB/consumer"
git archive "$FRAMEWORK_SHA:examples/oci-application-image-rush-repo" | tar -xf - -C "$LAB/consumer"
cd "$LAB/consumer"
git init -q
git add .
git -c user.email=fixture@example.invalid -c user.name=Fixture commit -qm 'fixture: initial managed project'
MODULE=$RD
TARGET=control-plane-api
```

The absolute module path is for **local diagnostics only**. In CI use `github.com/BootstrapLaboratory/rush-delivery@FULL_FRAMEWORK_SHA` with a published, trusted commit. The consumer SHA is a different value.

## 2. Initialize the consumer lock and verify a fresh clone

```bash
node "$RD/verify-lock/cli.mjs" init-lock --checkout . --module "$MODULE" --target "$TARGET"
git add -N -- dagger.lock
git diff -- dagger.lock
# Continue only after reviewing the pins.
git add -- dagger.lock
git -c user.email=fixture@example.invalid -c user.name=Fixture commit -qm 'build(dagger): pin managed preparation'
git clone -q --no-local . "$LAB/fresh"
cd "$LAB/fresh"
node "$RD/verify-lock/cli.mjs" verify-lock --checkout . --module "$MODULE" --target "$TARGET"
test -z "$(git status --porcelain)"
```

The verifier exercises committed source, even when called from a working tree. A fingerprint and exit code zero mean the exercised path finished without changing its pins. The framework’s checked-in SDK lock remains separate.

## 3. Direct call and bounded launcher

For the normal in-checkout placement, run from the fresh consumer. For an external placement, change **only the workspace**; source still refers to the same consumer.

```bash
CONSUMER=$(pwd -P)
REV=$(git rev-parse HEAD)
args=(workflow --git-sha="$REV" --event-name=workflow_call
      '--force-targets-json=["control-plane-api"]' --dry-run=true
      --application-image-provider=off)
dagger -m "$MODULE" --silent call "${args[0]}" --repo=. "${args[@]:1}" >"$LAB/direct.json"
git diff --exit-code HEAD -- dagger.lock
WS=$(mktemp -d "$LAB/workspace.XXXXXXXX")
git -C "$WS" init -q
git show HEAD:dagger.lock >"$WS/dagger.lock"
dagger -W "$WS" -m "$MODULE" --silent call "${args[0]}" --repo="$CONSUMER" "${args[@]:1}" >"$LAB/external.json"
git show HEAD:dagger.lock | cmp - "$WS/dagger.lock"
(cd "$WS" && "$RD/github-action/rush-delivery-local" --module="$MODULE" --repo="$CONSUMER" -- "${args[@]}") >"$LAB/bounded.json"
git show HEAD:dagger.lock | cmp - "$WS/dagger.lock"
node -e 'for(const p of process.argv.slice(1)) if(JSON.parse(require("fs").readFileSync(p)).dryRun!==true) process.exit(1)' "$LAB"/{direct,external,bounded}.json
test -z "$(git status --porcelain)"
```

If either comparison differs, stop. A successful Dagger command can still add a pin. Do not copy the external lock back automatically.

## 4. Prove refusal, then wire Git-source CI

```bash
# Disposable clone only: even a staged-only difference must not authorize delivery.
printf '\n' >>dagger.lock
git add -- dagger.lock
git show HEAD:dagger.lock >dagger.lock
if node "$RD/verify-lock/cli.mjs" verify-lock --checkout . --module "$MODULE" --target "$TARGET"; then
  echo 'ERROR: verifier accepted a staged change' >&2; exit 1
fi
```

For your real project, push the **reviewed** lock through its normal review process. From a credential-free verification job use the two [Git-source workflow fragments](../../verify-lock/README.md#protected-github-workflow), supplying the same trusted framework SHA in `uses:` and `module:`. No consumer checkout is required. The verification job may receive a contents-read token for that repository; the dependent delivery job alone receives release authority. Preserve the default success condition on `needs`. Never manufacture a receipt or substitute an unverified direct call. A package-only receipt is not a managed delivery approval.

After the trial, use the [job-specific cleanup pattern](../../.github/workflows/beta32-locks.yml) for the exact engine name and its `-state` volume, including on failure. The temporary directory printed by `printf '%s\n' "$LAB"` contains only this trial’s checkouts, lock and outputs; discard it after inspection. Do not prune the daemon.
