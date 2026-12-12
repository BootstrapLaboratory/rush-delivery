# Qualify the Dagger v1 beta.32 migration on an isolated branch

Base: `0ede2ba`. Decision experiment only: no tag, release, push or live consumer credentials. Keep stable v0.21.12, its state volume and the disposable-services roadmap unchanged. A failure before a workload starts is a failed prerequisite, not a workload test result.

- [ ] Check the actual consumer CLI, module discovery and TypeScript SDK on a cold engine. Compare legacy ingress with the native v1 module format. Verify ping and self-check.
- [ ] Run clean host contracts and type checking with generated candidate bindings; identify version-only failures separately from API changes. Validate both documentation sites if published instructions or contracts change.
- [ ] Qualify the launcher, remote module, Action, provider-off, managed and package-only package, security gates, disposable test socket and private synthetic OCI/sign/readback/deploy paths. Keep unavailable remote/release checks separate from local evidence.
- [ ] Document precise blockers, migrations required and go/no-go. Never substitute unit success or the standalone socket probe for an actual consumer call.

All beta CLI invocations (including help) must use an explicit isolated engine and leave-old-engines protection. Verify the stable engine ID and volume after cleanup. Stop for owner review before changing a public invocation contract or widening permissions.
