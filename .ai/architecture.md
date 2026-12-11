# AI Architecture Notes

Rush Delivery is a Dagger framework for Rush-based release automation. The
architecture goal is to keep the framework generic and move project-specific
behavior into metadata.

## Core Shape

The framework has three layers:

- Public Dagger API: callable entrypoints such as `workflow`, `validate`, and
  `self-check`.
- Stage orchestration: source acquisition, detect, validate, build, package,
  package release, deploy, and workflow composition.
- Metadata contracts: `.dagger/` files that describe targets, dependencies,
  providers, cache inputs, and runtime needs.

## Stage Boundaries

Source acquisition resolves a clean Dagger-owned workspace. Local development
uses `local_copy`; CI normally uses Git source mode.

Detect computes the CI plan from Rush project changes, forced target input, PR
base commits, and deploy tags.

Validate runs generic Rush validation and target validation metadata.

Build runs Rush build work for selected Package targets.

Package materializes artifacts and writes a package manifest. Managed Build
and Package are driven by services-mesh selections. In a valid mixed repo,
the explicit OCI API selects only Package metadata marked
`delivery: package_only`, with no mesh membership, dependencies or Deploy
metadata for those targets. Both paths use the shared Package security
pipeline. Explicit OCI Package never enters managed Deploy or npm release.

Package release reads release metadata, runs the standard Rush lifecycle, lets
Rush own versioning/publishing behavior, and pushes release commits for package
registries.

Deploy reads the package manifest and target metadata, then executes targets in
service-mesh wave order.

Workflow composes those stages into one release path.

## Framework Boundaries

Rush is the project model. The framework may call Rush, but should not hardcode
project-specific package behavior.

Metadata is the extension point. Adding a deploy target should primarily mean
adding or editing `.dagger/` metadata.

Provider adapters are optional. GitHub and GHCR are adapters, not architectural
requirements.

Target runtime containers receive only explicitly allowed environment variables,
files, workspace paths, and sockets.

Environment passthrough has no precedence order. `pass_env`, `map_env`, and
static deploy runtime `env` all add explicit container environment variables;
if they resolve the same output name with different values, the framework must
fail instead of silently overriding one value with another.

## Invariants

Provider-off local workflows must remain useful.

Dry-runs must not require live cloud credentials.

GitHub-specific behavior belongs in provider metadata or CI setup, not in the
core stage model.

Completed task files are archives. Do not edit files under `tasks/completed` or
`dagger/tasks/completed`; create a new task file for follow-up work.

Documentation should describe public contracts and architecture, not line-by-line
implementation details.
