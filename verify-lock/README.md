# Verify a consumer lock before delivery (beta.32 candidate)

Use the verifier when a protected delivery must stop **before it receives release credentials** if an exercised preparation lookup changes the consumer's committed root `dagger.lock`. The module has its own lock; never substitute that for the project's. A receipt records what was checked, not proof of permission to deploy.

## Local initialization and repair

The **ordinary** Action seeds a private workspace before the selection probe
and reuses it for delivery. In default Git mode it reads the regular root
`dagger.lock` blob at the full selected SHA; in `local_copy` mode it reads
the actual imported directory, even if `workdir` points elsewhere. A proven
missing file permits first use with an empty private workspace. Bad bytes,
symlinks or an unreadable commit stop the Action. Changes stay private and
are discarded at cleanup. `consumer-lock-sha256` identifies the initial bytes;
it is empty for first use and is **not** a receipt or a check for drift.

The default same-repository Git fetch uses the job's token (grant only
`contents: read` when possible), or pass `lock-source-read-token`. For a public
external HTTPS/HTTP/Git source no token is sent. For SSH, private mirrors, or
network access available only inside the engine, check out the intended
consumer separately and supply its path via `lock-source-checkout`; the Action
reads the blob by SHA, not HEAD or the working file. Delivery still uses Git
source mode. This override cannot authorize protected delivery. The Action
owns `-W`; do not override the workspace in raw arguments.

Use Linux, Node 24, Git, the checksum-pinned beta.32 CLI on PATH, and a job-owned candidate engine. Follow the [candidate runner setup and cleanup](../.github/workflows/beta32-locks.yml); set `DAGGER_LEAVE_OLD_ENGINE=true` before **any** beta CLI invocation. Once provisioned, select the engine with `DAGGER_ENGINE=container+docker://rd-beta32-<job-id>`. Keep the module checkout outside the consumer. Set these shell variables from the consumer root:

```bash
RD=/absolute/path/to/trusted/rush-delivery
MODULE="github.com/BootstrapLaboratory/rush-delivery@$(git -C "$RD" rev-parse HEAD)"
TARGET=control-plane-api
# For a purely local diagnostic before that module commit is pushed: MODULE=$RD
node "$RD/verify-lock/cli.mjs" init-lock --checkout . --module "$MODULE" --target "$TARGET"
git status --short
git add -N -- dagger.lock
git diff -- dagger.lock
# Only after reviewing the diff:
git add -- dagger.lock && git commit -m 'build(dagger): pin managed preparation'
node "$RD/verify-lock/cli.mjs" verify-lock --checkout . --module "$MODULE" --target "$TARGET"
```

The source is **committed HEAD** even for local initialization. Commit source/config edits before using this command to qualify them. Only explicit initialization copies validated pins back. It does not stage, commit, repair invalid files or change ignore rules. Missing, staged-only, symlinked, ignored/untracked substitute, malformed, or modified locks do not qualify. Success prints only a fingerprint. Repeat the last command from a fresh clone of the same commit; unrelated working-tree edits are neither qualified nor treated as lock drift.

For an explicitly packaged customer image add `--kind package-only --target matrix-worker` **instead of** the managed target, on both commands. For deliberate refresh, on a trusted local checkout run `dagger -W "$PWD" lock update --no-generate`, inspect the diff, rerun `init-lock` for each required selection, review and commit. Refresh only updates recorded lookups. A fully digest-pinned preparation that makes no new lookup can legitimately start with a version-header-only lock.

## Protected GitHub workflow

Use the named job engine over a local Unix Docker transport. Unset
`DAGGER_SESSION_PORT`, `DAGGER_SESSION_TOKEN`,
`_EXPERIMENTAL_DAGGER_RUNNER_HOST` and `DOCKER_CONTEXT` (an empty variable is
still set). If the socket is nonstandard, set `DOCKER_HOST` explicitly. The
gate refuses ambiguous inherited settings before preparing release inputs.
Verification imports Git tag refs for project commands such as
`git describe --tags`. The handoff rechecks their snapshot along with the
lock: if tags are added, moved or deleted between jobs, rerun verification.
This is a handoff check, not a lock on future changes at the remote.

Use separate, ephemeral jobs, each with a fresh engine and its own installed CLI as above. The verifier needs neither a consumer checkout nor a writable token. The optional Git token is only for the host's read of the current private GitHub repository. The CLI imports a fresh repository of Git objects at the requested commit, not your original Git config, worktree, sockets, environment or Docker credentials. No release environment, runtime file or raw argument is accepted.

The following are **job fragments**: supply the runner/engine setup and `if: always()` cleanup in **both** jobs using the [working runner example](../.github/workflows/beta32-locks.yml). Replace every `FULL_FRAMEWORK_SHA` with the same trusted 40-character candidate commit. The referenced module must be available to Dagger.

```yaml
jobs:
  verify-lock:
    runs-on: ubuntu-24.04
    permissions: { contents: read }
    outputs:
      receipt: ${{ steps.lock.outputs.receipt }}
    steps:
      # Install the pinned CLI and start this job's engine.
      - id: lock
        uses: BootstrapLaboratory/rush-delivery/verify-lock@FULL_FRAMEWORK_SHA
        with:
          module: github.com/BootstrapLaboratory/rush-delivery@FULL_FRAMEWORK_SHA
          git-sha: ${{ github.sha }}
          target: control-plane-api
          source-read-token: ${{ github.token }}
      # Always remove this job's engine and volume.
  deliver:
    needs: verify-lock
    runs-on: ubuntu-24.04
    environment: production
    steps:
      # Install the same CLI and start a different job-owned engine.
      - uses: BootstrapLaboratory/rush-delivery@FULL_FRAMEWORK_SHA
        with:
          require-verified-lock: 'true'
          verified-lock: ${{ needs.verify-lock.outputs.receipt }}
          lock-source-read-token: ${{ github.token }}
          module: github.com/BootstrapLaboratory/rush-delivery@FULL_FRAMEWORK_SHA
          git-sha: ${{ github.sha }}
          event-name: workflow_call
          force-targets-json: '["control-plane-api"]'
          docker-socket: ''
          dry-run: 'false'
          # Supply this project's normal provider, release inputs and permissions here only.
      # Always remove this job's engine and volume.
```

Protect the workflow definition. Keep normal success semantics on `needs`; do not use `always()` on delivery, invent a receipt, or pass release secrets at workflow scope. The receipt is deliberately **not a signed credential**. The protected Action re-reads the regular lock blob from the same commit, checks the binding and runtime, then supplies a fresh private workspace to both the selection probe and delivery. A missing output is a failure when `require-verified-lock` is set. Use disposable runners so abrupt process loss cannot retain a private job workspace.

The protected managed profile is deliberately narrow: one forced target, `workflow_call`, Git source on github.com, default prod/environment and prefixes, toolchain/cache providers off, no npm release and no raw argument/flag overrides. The OCI publication provider and deployment credentials belong **only** to delivery. A project that cannot exercise its preparation without private build/release inputs cannot use this receipt as an approval. Automatic tag-based selection, arbitrary launcher invocations and other live paths need their own qualified selection; a receipt for a different path cannot authorize them.

For a direct Git-source check use the same CLI with `--repository https://github.com/OWNER/REPO.git --sha FULL_CONSUMER_SHA` instead of `--checkout .`. For private sources supply a dedicated contents-read token as `RD_LOCK_SOURCE_TOKEN` and its matching `GITHUB_REPOSITORY=OWNER/REPO`. No token is needed for a public source.

## Direct calls and the bounded launcher

An unwrapped Dagger call or the [bounded local launcher](../github-action/rush-delivery-local) can initialize or extend a lock. Neither issues a receipt. Use the shared verifier against the committed checkout for the selection it actually supports. For an exploratory repeat outside the consumer tree:

```bash
CONSUMER=$PWD
WS=$(mktemp -d)
git -C "$WS" init -q
git show HEAD:dagger.lock > "$WS/dagger.lock"
# The launcher uses its working directory as Dagger workspace; pass source explicitly.
( cd "$WS" && "$RD/github-action/rush-delivery-local" --module="$MODULE" --repo="$CONSUMER" -- \
    workflow --event-name=workflow_call --git-sha="$(git -C "$CONSUMER" rev-parse HEAD)" \
    --force-targets-json='["control-plane-api"]' --dry-run=true )
git show HEAD:dagger.lock | cmp - "$WS/dagger.lock"
```

For direct calls use `dagger -W "$WS" -m "$MODULE" call …` from the consumer root, with the source passed explicitly. Put exports outside the checkout; remove only your private workspace afterward. Never copy drift back automatically. These manual comparisons are diagnostics, not substitutes for the protected Git-source job dependency.

A green check covers lookups actually exercised on the specified preparation path. A later registry, signing, release or deploy path can need a lookup that preparation never made. This is **not** global frozen resolution. Normal scan, signature and deployment gates still apply; a post-publication diff cannot undo a write.
