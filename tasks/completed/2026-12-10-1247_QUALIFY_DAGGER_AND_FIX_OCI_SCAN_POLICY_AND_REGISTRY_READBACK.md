# Qualify Dagger and fix OCI scan policy and registry readback

Status: completed. Rush Delivery v0.10.0 is published and verified.

## Release evidence

- [Implementation PR #8](https://github.com/BootstrapLaboratory/rush-delivery/pull/8):
  final candidate `0e2ae944e42b1459ef1925d93f85ccb59caeae59`,
  merged as `401e56315e8ad1c9eb79b1a09aa3059f3651fe45` with the same tree.
  Candidate [CI](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48567476163),
  [private registry acceptance](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48567459719)
  and [consumer smoke](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48567452313)
  passed.
- [Merged CI](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48570141161)
  passed all 449 tests as a non-root user. The clean generated-SDK self-check
  also passed all 449. Tests cover mixed and Unknown-only scans, explicit
  allow, rated blockers, invalid reports and batch-wide signing/publication
  prevention. The archive verifier rejected single-byte changes independently
  in the manifest, config and layer, a missing blob, an incorrect descriptor
  size and an image with unchanged layers but different creation history.
- [Merged cold acceptance and matrix](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48570192664):
  CLI/engine v0.21.12/v0.21.12, first module call `ping`, private TLS GHCR
  build/scan/publish/sign, digest-preserving readback, Cosign signature,
  SPDX and SLSA verification, protected-value checks and digest-only Deploy
  passed. The private evidence gates exercised all three Package entrypoints
  and partial/missing/malformed/failed-write cases. Security and toolchain
  checks, all eight registry scenarios and namespace recovery passed.
- [Merged consumer smoke](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48570199026)
  passed 8/8 before tagging. The public [v0.10.0 release](https://github.com/BootstrapLaboratory/rush-delivery/releases/tag/v0.10.0)
  uses annotated tag object `ef317623c8d52de7eaf9ce36bf3fe7255148a766`,
  verified to peel to the merge SHA above. The downloaded `rush-delivery-local`
  matched the checked-in launcher byte for byte; SHA-256:
  `e58a1ea11e927e15df0415b488303735893c0cc6a3f3548631bf1c54c0666a3b`.
- [Tagged consumer smoke](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48573330506)
  passed 8/8 on the same SHA with `target_ref=v0.10.0` and
  `verify_release_asset=true`: both GitHub Action paths, the downloaded
  launcher and the remote module, each with filesystem-only and OCI
  provider-off consumers.
- Both documentation sites built; [Pages deployment](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48570141605)
  passed. The hosted [upgrade guide](https://bootstraplaboratory.github.io/rush-delivery/docs/upgrade-v0-10-0/)
  and [v0.9.1 archive](https://bootstraplaboratory.github.io/rush-delivery/docs/v0.9.1/)
  were reachable. All ten hosted v0.10.0 schemas, including
  [package-target](https://bootstraplaboratory.github.io/rush-delivery/schemas/v0.10.0/package-target.schema.json),
  matched their checked-in copies byte for byte.

## Qualification history

Maintainer evidence: implementation branch started at `9e4bc7f`, peeled
v0.9.1 at `db35bb8eefef173aa052b1264b973bdb0794912d`. Upstream stable
v0.21.12, three distinct fresh engine containers. On the released source,
v0.20.7/v0.20.7 failed in the TypeScript SDK constructor (outer trace did
not expose the client's specific import cycle); v0.21.11/v0.21.11 returned
`rush-delivery ready`. Candidate v0.21.12/v0.21.12 returned the same exact
response. All three identities were obtained from the connection handshake.
Prior docs were frozen separately in `403690b`. An isolated v0.21.12
socket probe preserved the submitted file's SHA-256; a registry readback
of a single-platform public subject returned its exact manifest digest.
These probes are not substitutes for the private registry or release gates.

Candidate `fb215d529642e31da1015e40cd6543a104bd9141`: [non-root PR
CI](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48562971294)
and [all eight consumer smoke combinations](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48562958300)
passed. The [first hosted cold qualification](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48562964825)
failed its startup assertion before the one-image fixture. No one-image
registry mutation was started in that run. It is not a successful live gate.

On `8de461d`, a clean non-root run and the generated-SDK clean self-check
each passed all 449 tests. [Consumer smoke](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48563853159)
passed 8/8. The [hosted acceptance run](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48563845768)
passed its cold handshake/ping, authenticated one-image publish/sign/readback/
Deploy fixture, namespace recovery and security-engine step. Final release
verification must be repeated after the partial-report and private-visibility
checks and on the merge SHA.

Final production tree at `ee3ed4b23650aed6c3bce5a2efcbee779bbd47f5`:
[direct non-root CI](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48565144469)
and local SDK self-check passed (449/449), [eight consumer surfaces](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48565170808)
passed, and [cold private-GHCR qualification](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48565287001/job/149218276234)
passed every live-OCI step including the partial/missing/malformed/failed-write
cases, all three public Package paths, toolchain caching and cleanup.
The [first complete eight-scenario matrix](https://github.com/BootstrapLaboratory/rush-delivery/actions/runs/48562964825)
passed its independent registry inventory and cleanup job. Both sites build;
Trunk has no new findings. The remaining commit adds verifier controls and
a restored handoff produced by the frozen v0.9.1 manifest formatter.

Start from Rush Delivery `main`. Planning baseline is `0ecf0d1`; the
released comparison is `v0.9.1` at
`db35bb8eefef173aa052b1264b973bdb0794912d`. Target **Rush Delivery
v0.10.0** for the combined change. This is a proposed minor release on the
0.x line because it adds operator-visible policy and evidence retrieval and
raises the supported Dagger runtime. Use the normal release process. The root
package is a Dagger module and its package.json has no release version.

## What prompted this work

1. On a clean engine the client ran `call ping` against the released commit.
   The handshake confirmed CLI **and** engine v0.20.7. Before our method ran,
   the Go package `typescript-sdk` imported `github.com/dagger/otel-go`, then
   `go.opentelemetry.io/otel`, its `internal/global`, `otel/log`, and
   `internal/global` again. Go rejected the import cycle. The same Rush
   commit returned `rush-delivery ready` on v0.21.11. The TypeScript SDK
   runtime is itself a Go module. Dagger v0.21.11 includes an upstream fix
   for that generated dependency cycle. The trace localizes the failure to
   SDK initialization. Record an independent cold run during qualification.
   [Tagged SDK runtime](https://github.com/dagger/dagger/blob/v0.20.7/sdk/typescript/runtime/dagger.json)
   · [Dagger fix](https://github.com/dagger/dagger/pull/14646).
2. Grype 0.116.1 defines an unrated severity. The following **valid** input
   fails in our parser at the second match. The existing negative unit test
   explicitly requires that failure. In a real mixed report this hides the
   rated totals. Package discards the file handle on rejection and its public
   failure reports only a stage.
   [Upstream severity definitions](https://github.com/anchore/grype/blob/v0.116.1/grype/vulnerability/severity.go)
   · [Current scan tests](../../test/application-image-scan.test.ts).

   ```json
   {
     "matches": [
       { "vulnerability": { "id": "fixture-high", "severity": "High" } },
       { "vulnerability": { "id": "fixture-unrated", "severity": "Unknown" } }
     ]
   }
   ```

3. On v0.21.11 the client reports successful publication and independent
   Cosign verification in a private TLS registry. Twice the fixture then
   reported `Acceptance OCI image archive does not bind the published digest.`
   They compared the original registry manifest with the signed subject and
   observed changed config creation/history fields in Dagger's re-export
   with equal layer bytes. The harness does perform this re-export and then
   compares manifest identities. Keep that identity check. Replace the source
   of bytes used for **post-publication acceptance**. The pre-publication
   tarball supplied to Syft and Grype has a different purpose.
   [Fixture](../../test/scripts/run-oci-acceptance.sh) · [Verifier](../../test/scripts/verify-oci-acceptance.mjs).

## Phase 1 — Establish the baseline and qualify module startup

- [x] Read the [architecture](../../.ai/architecture.md), [conventions](../../.ai/conventions.md),
      [development guide](../../docs/development.md), and the
      [v0.9 release record](./2026-08-03-1729_RUSH_DELIVERY_DEPLOYMENT_ENVIRONMENT_COMPATIBILITY.md).
      Record the starting SHA, peeled release tag, candidate versions and
      intended release number. Check for intervening releases before assigning
      versioned paths. Use a branch for implementation.
- [x] As of 2026-12-10, the upstream stable candidate is **v0.21.12**.
      At implementation start check [Dagger's stable release](https://github.com/dagger/dagger/releases/latest),
      exclude prereleases, and record one exact candidate tag, source and
      matching CLI/engine identities. If the stable tag has advanced, review
      the intervening compatibility changes before selecting it. Use exact
      pins for builds, CI and documentation.
- [x] In separate disposable runners or dedicated fresh engines with distinct
      empty state volumes, run the _unchanged_ released module on v0.20.7
      and v0.21.11. Use a clean source checkout and an empty generated SDK.
      Capture `dagger version`, the engine version from the connection
      handshake, the source SHA, and `dagger call ping` output or first
      redacted causal error. Label client and maintainer observations. If the
      historical resolver now produces another outcome, record it accurately
      and continue to the candidate. Keep shared engines and caches intact.
- [x] In a third isolated environment align [dagger.json](../../dagger.json),
      the local CLI, [devcontainer](../../.devcontainer/Dockerfile), [Action
      CLI default](../../action.yml), and exact CLI pins in the release-smoke
      and OCI acceptance workflows with the selected candidate. Inventory
      active references with `rg --hidden '0\.20\.7' .devcontainer .github action.yml dagger.json docs src test`.
      Audit the Action adapter and generated SDK API for compatibility.
      Change another dependency only for an identified requirement and record
      the pin and test that justifies it. Keep the existing Grype, Syft,
      Cosign, Node, Yarn and Rush pins for the baseline comparison.
- [x] Make the first module call on the fresh candidate engine
      `dagger call ping`. Require the exact result `rush-delivery ready`.
      Run `dagger call self-check`; if the old runtime prevented the baseline
      self-check, record that and use the candidate as the working baseline.
      Qualify remote `-m` loading as well as local loading. Keep generated
      `sdk/` out of Git. A changed CLI banner, a warm engine, and a clean
      checkout against an existing volume each prove less than a cold handshake.

## Phase 2 — Parse the report, apply policy, expose safe counts

Start in [scan-policy.ts](../../src/application-images/scan-policy.ts),
[package-image.ts](../../src/application-images/package-image.ts), the
[target model](../../src/model/package-target.ts),
[metadata parser](../../src/stages/package-stage/parse-package-target.ts) and
[target schema](../../schemas/package-target.schema.json).

- [x] Distinguish the scanner's six recognized severities from the five rated
      entries allowed in `artifact.scan.fail_on`. Normalize scanner strings
      with the existing trim/lowercase behavior. Recognize the literal
      `unknown`; treat other strings, missing/empty values, non-strings,
      malformed matches, invalid JSON and missing/blank IDs as invalid output.
      An explicit empty `matches` array is valid. Use runtime validation on
      parsed JSON; a TypeScript cast does not validate it.
- [x] Add optional OCI target metadata `artifact.scan.on_unknown: block | allow`.
      Default to `block` when absent. Make parser and JSON Schema agree on
      allowed values and field location. Preserve required nonempty, unique
      five-value `fail_on`, existing `ignore_file`, and exact-set semantics.
      Thread the decision through planning and preparation. An old target
      with `fail_on: [high, critical]` must continue to block unrated results.
      Do not infer consent from omission in an existing list.
- [x] For fully valid reports count evaluated entries in `matches` per
      severity, including zero buckets, before applying policy. Count
      repeated IDs as multiple matches. Keep Grype's ignored/suppressed
      entries outside those totals. Block if any configured rated severity
      has matches, or if Unknown has matches and its effective policy is block.
      Retain scanner-execution failure, malformed report and valid-policy
      rejection as distinct outcomes. Never present partial counts from a
      malformed report as a complete assessment.
- [x] Carry a **typed** summary through [preparation and batch errors](../../src/stages/package-stage/oci-package-results.ts)
      to the actual operator-facing command. Use allowlisted reasons, a
      validated target identifier, effective policy and numeric counters.
      Report accepted Unknown counts too. Never concatenate untrusted scanner
      strings, IDs, exception bodies, package names, file paths inside the
      image, credentials or full JSON into shareable errors, logs or traces.
      A typed summary must survive the existing stage sanitization.
- [x] Keep the existing success manifest's rated `scan.policy` meaning.
      For an explicit `allow` decision, record the exception in an optional
      `evidence.scan.on_unknown: "allow"` field in the new contract. Emit
      the established shape for default/block. Teach the [manifest parser](../../src/stages/package-stage/package-manifest.ts),
      [model](../../src/model/package-manifest.ts), [schema](../../schemas/package-manifest.schema.json)
      and acceptance checks to recognize the extension and preserve strict
      keys. Read old successful bundles with the new release. An older strict
      reader can reject the opt-in shape; document producer/Deploy version
      pairing. Failed evidence never qualifies as a `result: "passed"` handoff.
- [x] Preserve the batch barrier. Await all started preparations. If any
      target fails, publish and sign zero selected images and skip downstream
      release/Deploy. Keep planned/dry-run OCI paths credential-free where
      currently supported. Directory/archive-only targets retain their
      existing behavior and output shapes.

### Required regression cases

Use the real parser and the normal Package error formatter in tests.
With `fail_on: [high, critical]`, require the following results.

| Report                                                            | Unrated policy            | Expected result                        |
| ----------------------------------------------------------------- | ------------------------- | -------------------------------------- |
| Client's exact JSON                                               | absent                    | High 1, Critical 0, Unknown 1. Block.  |
| High + Critical + Unknown                                         | allow                     | High 1, Critical 1, Unknown 1. Block.  |
| Unknown only                                                      | absent and explicit block | Unknown 1, rated counts zero. Block.   |
| Unknown only                                                      | allow                     | Unknown 1. Pass the scan gate.         |
| Empty matches                                                     | absent                    | Six zero counters. Pass the scan gate. |
| Missing severity, null, blank, typo, malformed ID or invalid JSON | allow or block            | Invalid scanner output. Block.         |

- [x] Cover every row plus `[high]` with Critical only, normalized casing,
      duplicate vulnerability IDs, and a clean sibling alongside a failed
      target. Use [scan tests](../../test/application-image-scan.test.ts),
      [batch tests](../../test/oci-package-results.test.ts), metadata/schema and
      manifest round-trip tests. Drive one failure through each public
      packaging path. Check zero publication/signing calls and absent success
      manifest. Keep deterministic tests independent of the live Grype DB.

## Phase 3 — Recover original evidence from the failed invocation

Today `scanImage` holds a Dagger `File`; throwing loses the return value.
[Package assembly](../../src/stages/package-stage/execute-package-plans.ts)
exports evidence after finalization. Public Package functions return a
`Directory`, and [workflow](../../src/workflow/workflow.ts) returns a string.
A second call can execute a different scan against an updated database.

- [x] Keep the original Grype `File` from the exact scanner execution through
      validation/policy rejection. Keep any available report when another
      preparation step fails. Distinguish a scanner that produced no file,
      a retained report, and a failure to retain it. Preserve bytes, including
      formatting and trailing newline; compute SHA-256 over those bytes.
- [x] Prove the failure transport on the selected engine **before** wiring
      all entrypoints. Use a single evaluation with a typed result carrying
      the safe outcome plus a dedicated private diagnostics directory of
      files. Keep existing public calls strict and reuse the same execution
      core. In the evidence-capable caller, retain the result in one Dagger
      session, export its private directory, then surface the original failed
      status. Keep diagnostic export errors independently identifiable. Wire
      changes consistently through the [module API](../../src/index.ts), [local
      source adapter](../../src/local-source/local-source.ts), [launcher](../../github-action/rush-delivery-local)
      and [Action input preparation](../../github-action/prepare-workflow.sh).
      Where a caller-driven private sink is a smaller working design,
      it must satisfy the same one-run byte identity, isolation and failure
      tests. Record which transport works and its invocation here.
- [x] Deliver a tested operator path for standalone `package-deploy-targets`,
      `build-and-package-deploy-targets` and composed `workflow`, including
      the Action. Preserve existing return types, successful stdout and
      nonzero exit semantics. Provide one command/Action example for retrieving
      the evidence from the failing run. First-party wrappers should retain
      reports by default in caller-owned private storage on failure; support
      an explicit protected destination for automation. For a bare module
      invocation with no authorized export destination, report availability
      truthfully and document the evidence-capable invocation up front.
      A failed call followed by rerunning Package, an opaque cache ID, or a
      temporary directory removed before retrieval fails this gate.
- [x] Scope the export to the invocation and failed target(s). Use a new
      owner-only directory outside the source/build context and workflow
      bundle, files readable only by the owner, safe names, and atomic
      completion. Document lifetime, cleanup, and how an authorized job
      retains it beyond an ephemeral runner. Caller controls the destination;
      project metadata cannot redirect reports. Keep raw reports out of
      public artifacts, traces, summaries, cache uploads and Deploy mounts.
      Leave the existing successful evidence path and digest verification intact.
- [x] Integration-test a rejected real execution path with a deterministic
      scanner response. Independently compare saved bytes and digest with
      the original, after command failure. Test concurrent runs/targets,
      missing report, failed write and a synthetic sensitive value. Assert
      that only the private file contains the sentinel and that the caller
      reports an export failure without losing the primary reason. Confirm
      the scanner runs once, even when evidence is retrieved.

## Phase 4 — Read back the published OCI bytes

- [x] Replace the second `from <published reference> | as-tarball` in the
      [one-image runner](../../test/scripts/run-oci-acceptance.sh). Start with
      the validated `repository@sha256:…` from Package. Read the original
      manifest by digest with the correct media type, then its config and
      compressed layers by descriptor. Build a local OCI layout/archive
      containing those exact bytes. Only the local layout index/envelope
      may be newly generated. Leave the pre-publication SBOM/scan input alone.
      [OCI Distribution specification](https://specs.opencontainers.org/distribution-spec/).
- [x] Prefer an existing registry client that can preserve digests inside
      the Dagger harness. A candidate is a reviewed, digest-pinned Skopeo
      container with `copy --preserve-digests` and an explicit source auth
      file. Prove it works against the fixture's private trusted-TLS registry
      and media type. If it converts the manifest or fails to preserve it,
      use a raw manifest/blob reader. Keep the harness independent of a host
      Docker socket/CLI. Pass auth via the existing secret mechanism; preserve
      trusted CA validation, bounded read retries/timeouts and cleanup. Read
      only from the expected repository. A registry redirect to blob storage
      must not forward registry authorization to a different host. Keep
      the original publish/sign/deploy commands single-attempt.
      [Skopeo copy semantics](https://github.com/podman-container-tools/skopeo/blob/main/docs/skopeo-copy.1.md).
- [x] Independently hash raw manifest bytes against the signed, published
      subject. Check every referenced descriptor's size and SHA-256 before
      consuming a blob. Keep the single-platform fixture scope. If the
      signed root is an index, verify its exact bytes and descriptor chain to
      the supported platform, or reject it explicitly; never substitute the
      child digest for the root. Preserve the existing archive/decompression
      limits and bound registry transfers, entry counts and temporary storage.
- [x] Reuse the [archive verifier](../../test/scripts/verify-oci-acceptance.mjs)
      for config/history, decompressed layer contents, archive envelope and
      existing protected-value/routing checks. Keep independent Cosign image
      signature, SPDX and SLSA attestations bound to the exact reference,
      local evidence hashes and digest-only Deploy. Verify archive identity
      and protected bytes before invoking the fixture's Deploy step, and
      retain the final Deploy result verification.
- [x] In [harness tests](../../test/oci-acceptance-harness.test.ts), replace
      assertions that require the old Dagger export. Test a valid exact-byte
      archive. Change one byte (same length) in turn in manifest, config,
      and layer **without updating the expected digest/descriptors**. Require
      failure before Deploy for each, even with a valid signature on the
      original subject. Cover changed history with identical layers, missing
      blob, wrong size, wrong subject, protected data in actual config/layers,
      and failed attestation. Capture only safe failure classes. Exercise at
      least one one-byte negative through the same verifier used by the live
      fixture, on a private copy of the archive.

## Phase 5 — Documentation, schemas and upgrade path

- [x] **Before editing current public docs**, freeze v0.9.1 docs from its
      tag. Add v0.9.1 to the snapshot generator's published versions and run
      `npm --prefix website-docusaurus run sync-versioned-docs` in an
      isolated checkout with all referenced tags. The generator recreates
      its output tree. Review the new docs/sidebar/list and verify all older
      snapshots match the baseline. Use [development instructions](../../docs/development.md).
- [x] Update root schemas and create a complete `schemas/v0.10.0/` snapshot
      with exact versioned IDs, editor hints and tests. Preserve every released
      schema directory, especially v0.9.1. Validate old and new metadata and
      successful handoffs against their proper schemas, including filesystem
      consumers, provider-off, and separately restored v0.9.1 OCI bundles.
- [x] Update the [OCI production guide](../../docs/oci-application-images.md),
      [troubleshooting](../../docs/oci-application-image-troubleshooting.md),
      [tutorial](../../docs/tutorial/oci-application-images/README.md), API,
      Action/CLI usage, canonical example, upgrade guide and maintainer docs.
      Show default and opt-in policy, expected counts for the supplied JSON,
      a failing invocation with private evidence recovery and a shareable
      diagnosis. Distinguish scanner failure, policy rejection, SDK load
      failure, registry transport and digest mismatch. Explain the runtime
      prerequisite for every project: existing teams can keep their target
      YAML; callers overriding the CLI or providing their own engine must
      align it with the qualified pair when adopting the new Rush release.
- [x] Align README/module/Action pins, both sites' current docs trees,
      version selectors, schema URLs, provenance builder ID/buildType,
      release smoke defaults and verifiers. Update
      [documentation contracts](../../test/documentation-contract.test.ts) and
      the launcher checksum if its bytes changed. Check active examples for
      stale values individually. Preserve tag-specific references in historical
      docs, fixtures and compatibility tests.

## Phase 6 — Verify the candidate and ship the exact tested commit

- [x] Install root dependencies with `yarn install --frozen-lockfile`. Run
      direct `npm test` as a normal user in a clean checkout, matching
      [PR CI](../../.github/workflows/ci.yml). Commit candidate changes before
      running `npm run self-check:clean`, which archives HEAD and runs
      `yarn typecheck` and tests with Dagger's generated SDK. Keep direct
      non-root CI independent of ignored SDK state. Run applicable shell
      syntax/lint, Trunk and `git diff --check`.
- [x] Install each site's own lockfile with `npm ci --prefix website` and
      `npm ci --prefix website-docusaurus`. Run `npm --prefix website-docusaurus run sync-versioned-inputs`,
      `npm run site:check`, `npm run site:build`, `npm run site:docusaurus:check`
      and `npm run site:docusaurus:build`. Check links, rendered examples,
      version selection, editor schemas and archive immutability.
- [x] Add a reproducible **cold-engine** job or equivalent maintained harness
      to [manual OCI acceptance](../../.github/workflows/oci-acceptance.yml).
      Start from empty engine storage on the exact candidate SHA. Record the
      handshake; make `ping` the first module call, then run the original
      full one-image fixture. The existing live job warms the engine with
      other tests first. Reserve separate clean state or reorder it. Exercise
      the authenticated private trusted-TLS path with harness-owned, disposable
      credentials and repository scope. Require build, Grype, publish, sign,
      both attestations, exact-byte readback, protected-value checks, Deploy
      and verified cleanup. Use infrastructure owned for this test.
- [x] Also run the existing credentialed `live-oci` and
      `v081-live-matrix` jobs, including the security and provider/toolchain
      engine gates, all eight matrix scenarios and cleanup verification.
      Record the workflow head SHA, test outcomes and safe run links. Keep
      ordinary PR CI read-only. Missing live credentials, a timed-out
      mutation or unverifiable cleanup leaves the live gate open; reconcile
      actual registry state before retrying.
- [x] In [consumer smoke](../../.github/workflows/release-smoke.yml) dispatch
      with `target_ref=<candidate SHA>`, `expected_commit=<same full SHA>`,
      `verify_release_asset=false`. Require all eight combinations of the
      four consumer surfaces with filesystem-only and OCI provider-off.
      Review and merge through the repository flow. Re-run release gates
      against the exact merged SHA, including cold live acceptance and smoke.
- [x] After all pre-tag gates pass, create the **new** annotated Rush release
      tag on that merged SHA. Publish release notes with operator policy,
      evidence access, Dagger CLI/engine pair and upgrade steps. Attach the
      byte-matched `github-action/rush-delivery-local` as `rush-delivery-local`
      and publish its SHA-256. Verify the remote tag peels to the tested
      commit. Run exact-tag consumer smoke with `verify_release_asset=true`,
      verify the downloaded checksum, Pages deployment, new schema URLs and
      archived v0.9.1 docs. Record any post-tag discrepancy against that
      immutable tag and use a corrective release if needed.
- [x] Append evidence here before archiving: implementation/merge SHAs,
      selected Dagger pair and cold handshake, scan matrix and private
      recovery test results, tamper controls, live runs and cleanup, consumer
      smoke links, tag/asset digest and public docs/schema links. Keep raw
      reports, registry/image contents, keys and credentials in their private
      destinations. Move this task to `tasks/completed/` only when every
      gate has evidence; adjust relative links for the archived location.
