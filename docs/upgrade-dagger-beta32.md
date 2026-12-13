# Evaluating Dagger beta.32 from Rush Delivery v0.12.0

This is an opt-in **candidate**, not a released upgrade. Keep production on Rush Delivery `v0.12.0` and Dagger CLI/engine `v0.21.12` until the release gates pass. The reason to evaluate beta is concrete: its Unix socket forwarding can deliver both the bytes and the end-of-stream that an attached Docker SDK exec needs. Migrating the runtime does **not** add disposable services to the public Build API.

## What changes for a consumer?

| Surface | Candidate contract |
| --- | --- |
| Engine and module | Pin the framework by its full Git SHA, CLI to `v1.0.0-beta.32`, and engine to `v1.0.0-beta.32+1a5c6d85`. Use a separate named engine and state volume. Do not mix the stable Action/launcher with the candidate module. |
| Rush repository | No new `.dagger/` service declarations, project commands or deployment credentials are required by the runtime migration. A beta CLI invocation may create or extend the consumer’s root `dagger.lock`. Review and commit it; do not copy the framework’s lock. |
| Direct CLI or bounded launcher | The workspace owns the lock. A new workspace starts without your pins unless you seed it. Keep exports outside the source tree. An ordinary successful call does not check for drift. |
| Protected CI | Use a separate credential-free verification job for a supported selection. It reads the lock from the selected consumer commit, compares the bytes after preparation, and only then issues a receipt. A different target, runtime or module needs its own verification. |
| Ordinary Action | With Git source, use the selected commit's root lock even without checkout. With local copy, use the imported directory's lock. A missing lock allows first use, but a failed Git read is not absence. The Action discards its private workspace after the run. |

The verifier covers a single forced managed target, or a separately selected package-only path. Only the supported managed profile can feed the protected delivery Action. A green result does not freeze lookups made exclusively during live publication, signing or deployment; those gates still apply. If the project requires a guarantee against **every** new live lookup, do not use this candidate for that requirement.

On a clean framework checkout select the local module explicitly: `dagger -m . call ping` must print `rush-delivery ready`. For the composite Action, see the [CLI prerequisites and argument rules](../github-action/README.md).

## Canary, failures and rollback

The optional Rush install cache is mutable: a job reads the current registry tag even when its workspace has a lock. Otherwise the first cache hit could freeze an old archive for every later job. This exception is limited to the install-cache lookup; it does not disable locking for toolchain or application images.

1. Use a disposable Linux/amd64 checkout and job-owned engine. This is the platform exercised here; macOS, Windows, Linux/arm64 and alternative CI runner arrangements are not qualified by these results. Follow the [lock tutorial](tutorial/dagger-beta32-locks.md) without release credentials.
2. Verify a fresh clone of the same commit, then exercise the negative control. A malformed file, symlink, staged-only change, missing committed blob or new pin after a successful Dagger exit must stop verification. Do not hand-edit a lock to silence an unexplained difference.
3. If verification refuses: confirm the consumer SHA, module SHA, CLI/server pair, target and source mode. For genuine drift, reinitialize on a trusted clean checkout using that selection, review the diff, commit and reverify the new SHA. A Git read failure is not permission to fall back to another ref. Keep raw logs and private scanner evidence out of shared diagnostics.
4. If the canary fails, stop before a dependent release job. Restore the stable module **and** Action/launcher pins, return the CLI and engine selection to the supported stable pair, and revert candidate-only verifier wiring in the consumer. Revert the lock commit if it was introduced solely for this trial. Remove only the candidate resources you created. Changing pins cannot undo an image already published or a service already deployed.

See the [protected Action profile and limitations](../verify-lock/README.md) and the [stable upgrade guide](upgrade-v0.12.0.md). Exact-SHA hosted qualification, a private registry round trip and a decision to recommend the beta are separate gates.
