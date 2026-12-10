# Isolate Action inputs and validate workflows before probing OCI selection

Follow up the independent review of the filesystem compatibility fix for
v0.10.2. Deliver a pull request, not a tag, release or change to consumer
metadata. Keep the published launcher checksum and release documentation intact.

- [x] Choose a fresh private staging directory outside all local source imports
      before writing Action inputs. Cover runner temp under the checkout,
      symlinks, relative workdir paths, runtime mappings, both import policies
      and the lifetime of documented Action outputs. Do not require a valid
      evidence destination for a filesystem-only run.
- [x] Share the actual workflow preconditions with its selection probe: source,
      env overlays, execution-scoped metadata and release selection. No Detect,
      toolchain lookup or listener before a valid contract.
- [x] Add regression coverage with synthetic inputs, including a real engine
      missing-deploy-script case and a consumer smoke of the composite Action
      completing filesystem Deploy without importing private staged inputs.
- [x] Verify non-root tests, typecheck, clean Dagger self-check and local
      engine regressions. Record results. Push only the review branch and open
      a PR against main; leave merging, tagging and release qualification separate.

## Verification

The [implementation PR](https://github.com/BootstrapLaboratory/rush-delivery/pull/12)
targets main. Code commit `3ba20f3`: 469/469 ordinary-user tests with the
matrix temp override unset; 469/469 in clean Dagger self-check with its
generated SDK; typecheck, Trunk and [PR CI](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48654301815)
passed.

The [local engine fixture](../../test/scripts/run-filesystem-evidence-engine.sh)
on CLI/engine v0.21.12 completed a live filesystem Deploy via prepared Action
inputs with runner temp inside the consumer. Only the public fixture marker
remained there. Bounded and legacy mixed-repo selection succeeded; changing
a deploy tag stopped the guarded workflow before Build. Both the probe and
workflow failed on the missing deploy script before checking the toolchain.
Deterministic scanner rejection preserved the original private bytes across
all three Package paths without publication.

The [consumer smoke](../../.github/workflows/release-smoke.yml) now exercises
both composite adapters live. Its hosted run, merged-SHA qualification,
release metadata promotion, publishing, and post-tag verification are
separate release steps. This patch does not change the Dagger pin, customer
metadata schemas or the published v0.10.1 launcher.
