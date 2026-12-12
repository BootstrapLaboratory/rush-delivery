# Rebuilding the Linux rootless Podman devcontainer

This checkout uses a Docker CLI against **the host user's Podman API**. If moving from the old root profile, [migrate the home first](#before-the-first-rebuild-migrate-the-home). Then open the main checkout in the editor; that checkout's Compose file configures the devcontainer, not the file in another Git worktree. Run **Dev Containers: Rebuild Container**. Do not select any option that deletes volumes. The host editor must inherit `XDG_RUNTIME_DIR`; `$XDG_RUNTIME_DIR/podman/podman.sock` must already exist and be usable by the host user.

The session, terminal and project commands run as `node` (1000:1000); `sudo -n` is available for intentional administrative work. Podman's `keep-id:uid=1000,gid=1000` maps the invoking host user to that account even when the host UID is 1001. **Do not recursively chown the checkout before or after rebuild.** Container root in the old namespace was the host user, not host root. If preflight refuses a path, inspect it with `stat` on both sides and check the mapping; only consider a targeted ownership repair after identifying an actual foreign owner. Do not use global Git safe-directory exceptions or make the socket world-writable.

The only host runtime bind is the Podman socket directory, so socket replacement survives a service restart. A read-only mount protects the directory; the API still grants control of the host user's containers. Use this environment for trusted maintainer code. It does not grant a socket to Rush project subprocesses. This Compose profile requires rootless Podman; Docker Engine itself does not implement Podman's `keep-id` mode.

## What survives

- `/workspace`: a host bind mount, including `.git`, branch refs and objects.
- `/home/node`: named volume `rush-delivery-dev-node-home` for the developer's home, private tools and long-lived linked worktrees. Never place the only copy of a worktree under a container's `/tmp`. Do not clone a nested checkout into the consumer source tree to make it persistent.
- The previous `/root` volume is **not mounted** into the new session and is **not deleted**. Keep it as the recovery copy. Both homes contain private data.
- `/tmp` and the container writable layer are disposable. Git commits survive there **only** when the shared Git object store is elsewhere. Uncommitted and ignored files require a separate copy.

## Before the first rebuild: migrate the home

For the December root-to-node migration, **do this before opening the new container**. Finish active work, close all Stable and Insiders windows connected to this checkout and stop any other writers using either home volume. Keep them closed throughout the copy. In a **host terminal**, from the main checkout, as the same regular Linux user that owns the rootless Podman service, run:

```bash
bash .devcontainer/scripts/migrate-home.sh --dry-run
```

Preview (also the default with no arguments) mounts **both** homes read-only. Review the selected top-level entries, byte counts, exclusions and conflicting paths locally. File contents, tokens, key material and hashes are not printed. If a volume is in use, inspect the reported IDs with `podman ps`. Only if you confirm it is the old devcontainer and all editor windows have closed, run `podman stop <confirmed-id>` and retry. Do not stop unrelated containers.

If the plan looks right, keep the volumes offline and run:

```bash
bash .devcontainer/scripts/migrate-home.sh --apply
```

The helper uses the two existing named volumes and the pinned local image; there is no pull, network, host socket or checkout inside it. The source stays read-only. Regular files are staged and verified by SHA-256; new files belong to `node`, with only the source owner's access bits retained. Symlinks are copied as links, not followed. Absolute links under `/root` are relocated; other external targets must be supplied separately. This is a working profile, not a filesystem clone: hard-link relationships, ACLs, extended attributes and special permission bits are not reproduced.

- **Included by default:** unknown personal files, shell and Git configuration, SSH keys, file-backed gh and GPG credentials, local tools, VS Code settings, extensions and private extension data, Codex settings, auth and persisted chats. Do not upload the volumes or the conflict directory. An external keyring or hardware key is not part of the old home.
- **Left on the old volume:** sockets and FIFOs, the December worktree recovery archive, and specifically named caches, logs, runtime files, locks and lifecycle markers (see the [exclusion list](scripts/migrate_home.py)). Unknown lockfiles and SQLite WALs are not generically discarded. The staged extension indexes and Codex thread paths are relocated; arbitrary config files, chat text and extension databases are not searched and rewritten. Review custom absolute paths yourself.
- **On collision:** existing destination files win. Older conflicting entries are saved under `/home/node/.rush-home-migration-conflicts/` with their relative paths. For credentials, editor profiles, oh-my-zsh, worktrees and the beta CLI, a conflicting subtree is kept together; do not merge two live databases by hand. Compare shell startup customizations with the new container's managed defaults.
- **On failure:** keep both volumes, **do not rebuild yet**. A staging directory named `.rush-home-migration-incomplete` blocks automatic retry. An interruption during publication may have added some files; inspect the staging and destination before recovery. A successful apply writes `.rush-home-migration-complete` and also refuses to run again.

After rebuild, confirm `id`, check `gh auth status` locally (do not use `--show-token`), and verify an expected Git remote with a normal read-only operation. Inspect remote **Extensions: Installed** and one setting in the same `/workspace`; open this Codex thread and an older one. An agent process and an already unlocked key do not survive restart. Keep the old volume until these checks and the worktree checks below pass.

## After rebuild

```bash
cd /workspace
bash .devcontainer/check-runner.sh
id
cat /proc/1/comm /sys/fs/cgroup/pids.current /sys/fs/cgroup/pids.max
git status --short --branch
```

Expect UID/GID 1000, an init process at PID 1 and a PID budget of 8192. Init reaps orphaned children; larger limits alone do not fix accumulating zombies. A tighter host/user-slice limit still takes precedence.

If worktrees were copied to the persistent home **from this same repository**, repair their links before pruning worktrees or starting qualification. For the December migration the four copies are:

```bash
cd /workspace
git worktree repair /home/node/worktrees/{rush-delivery-beta32-review,rd-large-check,rd-baseline,rd-freeze}
git worktree list
cd /home/node/worktrees/rush-delivery-beta32-review
git status --short --branch
git rev-parse HEAD
```

Expect branch `spike/dagger-v1-beta32-qualification`, original tip `a212c3a2f812f254c72040dfac1f57dbede726b3`, and no local changes on that worktree. Two historical worktrees intentionally have local changes: leave those intact. The beta CLI was saved at `/home/node/.local/opt/dagger-beta32/bin/dagger`. Do **not** make it the global CLI: the main checkout still pins v0.21.12. Before running any beta CLI command, including `version`, follow the named-engine and `DAGGER_LEAVE_OLD_ENGINE` safeguards in the beta worktree's qualification task.

**Recovery:** If a worktree is missing, stop before running `git worktree prune` or creating another checkout of its branch. The migration also saved verified per-worktree tar archives, a branch bundle, the beta CLI and `SHA256SUMS` under `/rd-rebuild-backup-20261212-2021` inside the previous named home volume (`rush-delivery_devcontainer_home` here). An operator can mount that volume read-only for recovery: check the hashes, extract into **empty** private directories as the development user, then run `git worktree repair`. No need to restore the branch bundle when the branch already exists. To roll back the devcontainer, restore the previous devcontainer configuration in the main checkout and rebuild without deleting either home volume.
