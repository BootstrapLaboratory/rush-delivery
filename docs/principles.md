# The Rush Delivery Philosophy

**We are not building a new Rush. We are building a portable way for teams to
declare and run CI and delivery for their Rush projects.**

**Rush** is in the name because Rush remains in charge of what it already does
well: managing the monorepo, understanding project dependencies, running
project-defined build and test commands, and applying the project’s package
versioning and publishing policies. A team should not have to recreate its
Rush project graph, rewrite a working build, or give up a Rush capability to
adopt Rush Delivery.

**Delivery** is in the name because a successful build is not always the end
of the job. A team may need to publish an npm package, ship a signed image for
customers to run themselves, or deploy a service to a server. Rush Delivery
connects the existing Rush workflow to those outcomes. It supports the full
path from source to delivery without requiring every project to take every
step.

**Security comes first.** This applies to both the system we design and the
instructions we give its operators. Before granting a capability, ask whose
code will use it, what it can reach, and who else could be affected. Grant
only the access the job needs. Show the safe path first, and explain the
consequences of a dangerous grant *before* asking anyone to make it.

With that constraint, three principles guide how we build Rush Delivery:

1. **Declare the delivery process; reuse the project’s commands.** The
   repository describes its delivery targets, what each target produces, and
   where it belongs. If Rush already knows how to build a project, Rush
   Delivery calls Rush. The team should not have to describe the same build a
   second time in CI.
2. **Make the workflow portable.** Dagger lets the same delivery logic run on
   a developer’s machine and in CI. A CI provider can trigger the workflow and
   supply credentials, but it should not be the only place where the workflow
   is defined or understood.
3. **Support the whole path; let the project choose the destination.**
   Publishing a package, distributing an image, and deploying a managed
   service are different outcomes. The team declares which one it intends.
   Publishing an artifact does not, by itself, mean deploying it.

In one line: **Keep Rush as Rush. Let the project declare what delivery means.
Use Dagger to run it portably.**

## Engineering principles

An operator should be able to answer four questions after a run: Why was this
target selected? What was built? Which checks passed? What, if anything, was
published or deployed?

1. **Keep customer-specific rules out of the core.** If a change needs an
   `if` that names a customer or a project, look for the rule that belongs in
   the repository’s [delivery metadata](metadata.md) or its own commands.
   A project can choose its own cloud and registry. Choosing a
   [provider adapter](providers.md) must not make it a requirement for other
   projects.
2. **Require explicit intent at stage boundaries.** For example, a
   [package-only OCI target](tutorial/oci-application-images/09-package-only-images.md)
   opts in with `delivery: package_only`. It goes through the same OCI Package
   security checks as a managed image, but is ineligible for managed Deploy.
   Omitting an ordinary managed target from the services mesh is still a
   configuration error, not a way to opt in.
3. **Know what a local check proves.** A developer should be able to inspect
   target selection, validate configuration, and investigate failures before
   pushing a commit. A [local dry run](tutorial/10-local-dry-runs.md) can
   show that the intended targets were selected. It cannot prove that a
   registry will accept a push or that the CI identity can deploy. Check
   those claims against the actual integration.
4. **Grant access to the operation that needs it.** A build does not need
   production deploy credentials just because deployment comes later. Pass
   only the secrets, files, and other inputs a stage needs. If two declared
   inputs assign different values to the same environment variable in a
   target’s runtime, report the conflict rather than silently choosing a winner.
   Distinguish what the framework enforces from what the operator must provide:
   granting a [Docker API socket only during tests](managed-test-services.md#granting-the-docker-api)
   limits **when** code can use it, not **what** the engine lets that code do.
5. **Require evidence for success.** For a [published OCI image](oci-application-images.md),
   a successful push is not enough: the image must be retrievable by its
   immutable digest, and Package must verify its signature and attestations
   against that digest before recording success. An inconclusive mandatory
   check is not a pass. Operators
   need to know which check stopped delivery without putting credentials or
   private image contents in shared logs.
6. **Preserve the meaning of existing configurations.** Adding an optional
   feature should leave a valid configuration that does not opt in working as
   before. When an unsafe default or a public contract must change, document
   who is affected, what they must change, and how to verify the upgrade
   before a production release.
7. **Make the feature usable without its author.** Schemas define the shape
   of metadata; validation checks how the pieces fit together. A guide
   should explain when to use a feature, a tutorial should give a working
   example, and tests should cover both success and deliberate rejection.
   For production, show operators how to verify the result and what to do
   when delivery stops.
