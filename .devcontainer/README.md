# Rebuilding the Linux rootless Podman devcontainer

This checkout uses a Docker CLI against **the host user's Podman API**. If moving from the old root profile, [migrate the home first](#before-the-first-rebuild-migrate-the-home). Then open the main checkout in the editor; that checkout's Compose file configures the devcontainer, not the file in another Git worktree. Run **Dev Containers: Rebuild Container**. Do not select any option that deletes volumes. The host editor must inherit `XDG_RUNTIME_DIR`; `$XDG_RUNTIME_DIR/podman/podman.sock` must already exist and be usable by the host user.

The session, terminal and project commands run as `node` (1000:1000); `sudo -n` is available for intentional administrative work. Podman's `keep-id:uid=1000,gid=1000` maps the invoking host user to that account even when the host UID is 1001. **Do not recursively chown the checkout before or after rebuild.** Container root in the old namespace was the host user, not host root. If preflight refuses a path, inspect it with `stat` on both sides and check the mapping; only consider a targeted ownership repair after identifying an actual foreign owner. Do not use global Git safe-directory exceptions or make the socket world-writable.

The only host runtime bind is the Podman socket directory, so socket replacement survives a service restart. A read-only mount protects the directory; the API still grants control of the host user's containers. Use this environment for trusted maintainer code. It does not grant a socket to Rush project subprocesses. This Compose profile requires rootless Podman; Docker Engine itself does not implement Podman's `keep-id` mode.

## What survives

- `/workspace`: a host bind mount, including `.git`, branch refs and objects.
- `/home/node`: named volume `rush-delivery-dev-node-home` for the developer's home, private tools and [local Git worktrees](#local-git-worktrees).
- The previous `/root` volume is **not mounted** into the new session and is **not deleted**. Keep it as the recovery copy. Both homes contain private data.
- `/tmp` and the container writable layer are disposable. Git commits survive there **only** when the shared Git object store is elsewhere. Uncommitted and ignored files require a separate copy.

## Local Git worktrees

Keep the main checkout at `/workspace`. Create each additional local development, review or qualification worktree in `/home/node/worktrees/<name>`, on the persistent home volume and outside the source checkout. This applies even to a short review: a container rebuild can discard uncommitted changes under `/tmp`.

For example, to create a new branch and worktree from the main checkout's current commit:

```bash
mkdir -p /home/node/worktrees
git -C /workspace worktree add -b review/example /home/node/worktrees/review-example HEAD
git -C /workspace worktree list
```

If the branch already has a worktree, use the path from `git worktree list`. Disposable checkouts created by automated tests or CI for a single run are test fixtures, not a place to keep developer work.

## Before the first rebuild: migrate the home

For the December root-to-node migration, **do this before opening the new container**. Finish active work, close all Stable and Insiders windows connected to this checkout and stop any other writers using either home volume. Keep them closed throughout the copy. In a **host terminal**, from the main checkout, as the same regular Linux user that owns the rootless Podman service, run:

```bash
bash .devcontainer/scripts/migrate-home.sh --dry-run
```

Preview (also the default with no arguments) mounts **both** homes read-only. The destination must be empty. Review top-level entries, byte counts and the number of Unix sockets. For this retry expect both `worktrees` and `rd-rebuild-backup-20261212-2021`. File contents, tokens, key material and hashes are not printed. If a volume is in use, inspect the reported IDs with `podman ps`. Only if you confirm it is the old devcontainer and all editor windows have closed, run `podman stop <confirmed-id>` and retry. Do not stop unrelated containers.

If the plan looks right, keep the volumes offline and run:

```bash
bash .devcontainer/scripts/migrate-home.sh --apply
```

The helper uses the two existing named volumes and the pinned local image; there is no pull, network, host socket or checkout inside it. The source stays read-only. Regular files are staged and verified by SHA-256; new files belong to `node`, with only the source owner's access bits retained. Symlinks are copied as links, not followed. Absolute links under `/root` are relocated; other external targets must be supplied separately. This is a working profile, not a filesystem clone: hard-link relationships, ACLs, extended attributes and special permission bits are not reproduced.

- **Included:** all ordinary files and directories, including caches, logs, credentials, lifecycle markers, worktrees, recovery archives, both editor profiles and Codex databases with their WALs. FIFOs are recreated without reading them. Only Unix socket endpoints are skipped; a running process must create and serve them again. Unexpected device nodes stop migration. Treat both volumes as private.
- **Known path updates:** the staged extension indexes and Codex thread paths are relocated; arbitrary config files and conversation text are not rewritten. Existing filesystem links to external tools and external keyrings still need their targets. Stale cached state and lifecycle markers are deliberately retained: run the preflight yourself after rebuild.
- **No merging:** even a single pre-existing destination entry stops preview and apply. Do not open the new editor before apply or let Compose seed the empty home. Do not delete a populated volume to bypass a refusal without checking what is unique to it.
- **On failure:** keep both volumes, **do not rebuild yet**. A staging directory named `.rush-home-migration-incomplete` blocks automatic retry. An interruption during publication may have added some files; inspect the staging and destination before recovery. A successful apply writes `.rush-home-migration-complete` and also refuses to run again.

After rebuild, confirm `id`, check `gh auth status` locally (do not use `--show-token`), and verify an expected Git remote with a normal read-only operation. Inspect remote **Extensions: Installed** and one setting in the same `/workspace`; open this Codex thread and an older one. An agent process and an already unlocked key do not survive restart. Keep the old volume until these checks and the worktree checks below pass.

## After rebuild

```bash
cd /workspace
mountpoint /home/node && test -f /home/node/.rush-home-migration-complete
bash .devcontainer/check-runner.sh
id
cat /proc/1/comm /sys/fs/cgroup/pids.current /sys/fs/cgroup/pids.max
git status --short --branch
```

For this migration, if the mount or marker check fails, stop: the editor may be using the old container's writable layer, not the migrated volume. On the host, inspect the actual container with `podman inspect <id> --format '{{range .Mounts}}{{println .Destination .Name}}{{end}}'` and confirm `/home/node rush-delivery-dev-node-home`. Expect UID/GID 1000, an init process at PID 1 and a PID budget of 8192. Init reaps orphaned children; larger limits alone do not fix accumulating zombies. A tighter host/user-slice limit still takes precedence.

If worktrees were copied to the persistent home **from this same repository**, repair their links before pruning worktrees or starting qualification. For the December migration the four copies are:

```bash
cd /workspace
git worktree repair /home/node/worktrees/{rush-delivery-beta32-review,rd-large-check,rd-baseline,rd-freeze}
git worktree list
cd /home/node/worktrees/rush-delivery-beta32-review
git status --short --branch
git rev-parse HEAD
```

The restored worktree should still identify its original branch; its tip may have advanced since the backup. Leave historical worktrees and their local changes intact.

The managed-test-services feature branch pins Dagger `v1.0.0-beta.32` in its Dockerfile. A running devcontainer is not rebuilt when you switch branches. For qualification in an existing container, select the saved CLI at `/home/node/.local/opt/dagger-beta32/bin/dagger` in the qualification shell only. Before **any** beta CLI invocation (including `version`), set `DAGGER_LEAVE_OLD_ENGINE=true` and select a dedicated named candidate engine and state volume as described in the [qualification safeguards](../docs/tutorial/dagger-beta32-locks.md). Do not point the beta CLI at the stable engine. The released `v0.12.0` remains on Dagger `v0.21.12`.

**Recovery:** If a worktree is missing, stop before running `git worktree prune` or creating another checkout of its branch. The migration also saved verified per-worktree tar archives, a branch bundle, the beta CLI and `SHA256SUMS` under `/rd-rebuild-backup-20261212-2021` inside the previous named home volume (`rush-delivery_devcontainer_home` here). An operator can mount that volume read-only for recovery: check the hashes, extract into **empty** private directories as the development user, then run `git worktree repair`. No need to restore the branch bundle when the branch already exists. To roll back the devcontainer, restore the previous devcontainer configuration in the main checkout and rebuild without deleting either home volume.
