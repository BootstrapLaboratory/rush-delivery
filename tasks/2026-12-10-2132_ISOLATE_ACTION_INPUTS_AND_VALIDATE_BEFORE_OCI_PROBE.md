# Isolate Action inputs and validate workflows before probing OCI selection

Follow up the independent review of the filesystem compatibility fix for
v0.10.2. Deliver a pull request, not a tag, release or change to consumer
metadata. Keep the published launcher checksum and release documentation intact.

- [ ] Choose a fresh private staging directory outside all local source imports
      before writing Action inputs. Cover runner temp under the checkout,
      symlinks, relative workdir paths, runtime mappings, both import policies
      and the lifetime of documented Action outputs. Do not require a valid
      evidence destination for a filesystem-only run.
- [ ] Share the actual workflow preconditions with its selection probe: source,
      env overlays, execution-scoped metadata and release selection. No Detect,
      toolchain lookup or listener before a valid contract.
- [ ] Add regression coverage with synthetic inputs, including a real engine
      missing-deploy-script case and a consumer smoke of the composite Action
      completing filesystem Deploy without importing private staged inputs.
- [ ] Verify non-root tests, typecheck, clean Dagger self-check and local
      engine regressions. Record results. Push only the review branch and open
      a PR against main; leave merging, tagging and release qualification separate.
