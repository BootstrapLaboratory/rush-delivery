# Exact-SHA Action lock canary

The [hosted workflow](../../../.github/workflows/beta32-action-smoke.yml) uses
the public managed OCI example as a **separate Git repository**. All jobs
have only `contents: read`, install a pinned CLI and get a new GitHub-hosted
runner and engine. Runner teardown owns its container and volume. This
workflow never publishes an image, deploys or pushes Git refs.

1. From the trusted framework checkout at the exact candidate SHA, run
   `bash test/scripts/prepare-hosted-lock-fixture.sh /absolute/new/fixture`.
   The [script](../../scripts/prepare-hosted-lock-fixture.sh) prints the drift
   and complete commits. Inspect the repository; it contains only the public
   example, a test of `git describe --tags`, and synthetic lock data.
2. With the fixture owner's approval, make these refs available in a dedicated
   public GitHub fixture repository: the generated commits and the lightweight
   tags `rd-lock-fixture-base`, `rd-lock-fixture-drift` and
   `rd-lock-fixture-complete`. For a **new, empty** destination:

   ```bash
   git -C /absolute/new/fixture push "$APPROVED_FIXTURE_URL" \
     refs/heads/fixture:refs/heads/fixture \
     refs/tags/rd-lock-fixture-base refs/tags/rd-lock-fixture-drift refs/tags/rd-lock-fixture-complete
   ```

   Do not force-update or reuse a different project. An existing repository
   with those same immutable commits and tags needs no writes.
3. Use a reusable workflow pinned by its full SHA from an approved fixture
   workflow (also set `framework_sha` to that SHA). When called from the
   fixture repository, omit `fixture_repository` to exercise the Action's
   default repository URL. Alternatively, dispatch **Exact-SHA beta consumer
   Action** on the exact candidate branch with the same full `framework_sha`
   and `fixture_repository: OWNER/REPO`. GitHub manual dispatch requires the
   workflow to exist on the default branch. For a new, unmerged workflow use
   the reusable call from a trusted harness instead:

   ```yaml
   on: workflow_dispatch
   permissions: { contents: read }
   jobs:
     qualify:
       uses: BootstrapLaboratory/rush-delivery/.github/workflows/beta32-action-smoke.yml@FULL_FRAMEWORK_SHA
       with:
         framework_sha: FULL_FRAMEWORK_SHA
         # Only when the caller is not the synthetic consumer:
         # fixture_repository: OWNER/REPO
   ```

Require the final audit to pass. Ordinary Git, protected delivery after
verification in a different job, and bounded local-copy each assert the
selected OCI dry run and initial lock hash. The Git jobs check out only the
framework Action, not the consumer. The negative control accepts only a
successful preparation that **changed** the lock: no receipt, and the
downstream job must be skipped. An engine, network or Git failure is not
evidence of drift. Missing hosted evidence leaves qualification pending.

The fixture's complete lock was produced by the example's credential-free
managed preparation, not copied from the framework. For an intentional
refresh, regenerate it with the [local verifier](../../../verify-lock/README.md),
review the pins, regenerate both fixture commits, and qualify the new pair.
