# Managed Rush test acceptance (maintainer fixture)

Run reviewed synthetic code on Linux/amd64, with Node 24, the pinned beta.32
CLI/engine pair, and a **fresh named Dagger engine**. Use the existing
[candidate bootstrap](../../scripts/ci-candidate-engine.sh). Pass only an
operator-approved Unix Docker API socket with the pinned Alpine image
already available. The fixture labels its own test objects and checks that
they are removed; it never prunes or replaces the supplied engine.

```sh
node test/scripts/run-managed-test-acceptance.mjs \
  --test-engine-socket "$TEST_ENGINE_SOCKET"
```

`smoke` runs the full 11-root provider-off success and missing-socket
refusal. The default `matrix` adds warm, partial, missing-report, skip,
disjoint and PG/Redis-only controls. `live` requires a second fresh,
disposable Dagger engine. Set `RD_PHASE6_DISPOSABLE_ENGINE` to its exact
container name. The harness adds a short-lived CA to that engine and restarts
it, runs the skip refusal with a valid local provider, then verifies a signed
publication in an authenticated registry attached to that engine's network
namespace. No host port is published. Remove only the two candidate fixture
engines and their volumes at job end. Do not use any existing/shared Dagger
engine for `live`.

The local candidate checkout is the default module. To test a published
candidate, opt in with `RD_PHASE6_MODULE` set to an exact reviewed Git module
reference. Do not run these capabilities on untrusted PRs. Scratch data,
including the local registry credentials, stays outside the consumer checkout.
On interruption inspect only fixture-owned objects, or discard the disposable
job environment. No private JUnit evidence or raw failure log is published.
