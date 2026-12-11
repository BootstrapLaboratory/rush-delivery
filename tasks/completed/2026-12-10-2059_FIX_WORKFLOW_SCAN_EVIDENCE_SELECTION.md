# Keep filesystem workflows independent of OCI evidence recovery

Baseline: v0.10.1. On a live workflow a globally named OCI provider currently
starts a receiver before Detect selects targets. A filesystem-only run can
therefore fail before Dagger starts. This applies to both the standalone
launcher and the composite Action, not to the underlying filesystem Deploy.

- [x] Choose a selection-aware or deferred recovery design for both wrappers.
      Do not guess artifact kinds from text, rely on a local checkout in Git
      source mode, re-run a mutating workflow, or introduce a host dependency.
      Keep dry runs, provider off, caller-supplied sockets and explicit Package
      recovery working. Keep all existing storage and OCI publication protections.
- [x] Implement the correction and add permanent local regression tests,
      including mixed repositories, unused global provider and an unusable
      evidence root; test positive OCI rejection and private original bytes.
- [x] Run the direct suite and exercise the real Dagger engine with disposable
      inputs. Record what was simulated vs executed. No customer deployment,
      GitHub run or registry write is needed for this change.
- [x] Record local results and release implications. Leave the published
      v0.10.1 tag, release asset and its documented checksum immutable. Prepare
      a separate versioned release only when requested.

## Result

The [shared planner](../../src/workflow/package-selection.ts) classifies the
packages selected by Detect, not packages present elsewhere in the source.
Both wrappers use that decision before inspecting the requested evidence
root. The actual workflow independently checks its selection before the
application build. If the selection changed to live OCI and no socket is
available, it stops. An error or malformed decision is not a negative answer.
The probe can pull the configured Rush toolchain or prepare it locally; it
does not publish the toolchain or run Build, Package or Deploy.

## Local verification

- Dagger CLI and engine v0.21.12, disposable inputs. A directory-only run
  with a named provider and evidence storage inside its checkout passed on
  v0.9.1, failed on v0.10.1 before Detect, and passed with this change.
- [Engine regression](../../test/scripts/run-filesystem-evidence-engine.sh):
  pure directory, mixed repo with an unchanged OCI sibling, mixed repo with
  a forced directory target. Bounded and legacy imports reached a real Deploy
  script that compared artifact bytes. After a deploy tag was removed at the
  same commit, a newly selected OCI target stopped before Build without a
  receiver.
- [Action tests](../../test/github-action.test.ts) exercise Git, legacy and
  bounded argument construction, relative paths, strict boolean handling and
  the private listener. The bounded composite steps were also run locally
  against the engine: a deterministic rejected Grype report, one scan, no
  publication, original bytes retained with mode `0600` in a `0700` directory.
  The standalone launcher recovered the report without Node on the host PATH.
- [Rejection fixture](../../test/scripts/run-scan-rejection-engine.sh):
  verified separate Package, Build+Package and composed workflow rejection,
  including malformed and unknown severity controls. No production registry,
  hosted workflow or customer deployment was used.
- Direct `npm test`: 468 passed, 0 skipped as an ordinary user without
  `OCI_V081_MATRIX_TEMP_ROOT`. TypeScript, Dagger `self-check` on clean
  candidate sources and Trunk checks passed.
- No migration to customer `.dagger` metadata. The
  [launcher maintenance notes](../../github-action/README.md) cover matched
  module/launcher versions and the checksum promotion for a future patch.
  Not yet released.
