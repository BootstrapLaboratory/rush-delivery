# Qualify OCI preparation locally before the hosted release gates

- [x] Add an opt-in maintainer command for the canonical fixture on the pinned
      Dagger engine. Use the actual build, package plan, Syft, Grype and policy.
      Stop before publication, without registry credentials, signing keys,
      consumer configuration changes or a production test switch.
- [x] Keep preparation failure diagnostics identical locally and in single-image
      hosted acceptance. Disclose only fixed reason codes, including multiple
      failures, unavailable detail, and recognizable engine interruption. Do not
      expose logs, private reports or input values, or change mutation recovery.
- [x] Add deterministic regression tests for classification, redaction, success,
      failure and the no-publish boundary. Keep live scans out of ordinary tests.
- [x] Document local prerequisites, warm/cold behavior, failure handling and the
      separate hosted signing, readback, Deploy and real Action gates.
- [x] Run typecheck, ordinary tests and the opt-in command locally. Record actual
      results; never count a missing database or an interrupted engine as a
      successful scan. Do not dispatch CI, merge, or tag as part of this task.

Scope: maintainer tooling for the v0.10.2 candidate. Preserve the published
launcher, Dagger API, scanner policy and consumer metadata contracts.

## Local verification

The [maintainer command](../../test/scripts/run-oci-preparation.sh) passed on
Dagger CLI/engine v0.21.12, with real Syft 1.50.0 and Grype 0.116.1, the
canonical target policy, and no publication. The observed warm-engine run took
about four minutes; this is not a timing guarantee. A separate disposable copy
with a missing Dockerfile COPY source returned exit 1 and only the
`image-build` failure code. The regression covers Dagger's trailing trace
context, which is not included in the diagnostic.

Typecheck, Trunk and 471/471 ordinary-user tests passed with
`OCI_V081_MATRIX_TEMP_ROOT` unset. The local check does not retroactively
diagnose the earlier hosted failure. Qualify signing, immutable registry reads,
Deploy and the real composite Action separately on the release candidate SHA.
