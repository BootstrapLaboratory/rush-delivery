# Rebuilding the Linux rootless Podman devcontainer

This checkout uses a Docker CLI against **the host user's Podman API**. If moving from the old root profile, [migrate the editor data first](#before-the-first-rebuild-bring-the-editor-profile-across). Then open the main checkout in the editor; that checkout's Compose file configures the devcontainer, not the file in another Git worktree. Run **Dev Containers: Rebuild Container**. Do not select any option that deletes volumes. The host editor must inherit `XDG_RUNTIME_DIR`; `$XDG_RUNTIME_DIR/podman/podman.sock` must already exist and be usable by the host user.

The session, terminal and project commands run as `node` (1000:1000); `sudo -n` is available for intentional administrative work. Podman's `keep-id:uid=1000,gid=1000` maps the invoking host user to that account even when the host UID is 1001. **Do not recursively chown the checkout before or after rebuild.** Container root in the old namespace was the host user, not host root. If preflight refuses a path, inspect it with `stat` on both sides and check the mapping; only consider a targeted ownership repair after identifying an actual foreign owner. Do not use global Git safe-directory exceptions or make the socket world-writable.

The only host runtime bind is the Podman socket directory, so socket replacement survives a service restart. A read-only mount protects the directory; the API still grants control of the host user's containers. Use this environment for trusted maintainer code. It does not grant a socket to Rush project subprocesses. This Compose profile requires rootless Podman; Docker Engine itself does not implement Podman's `keep-id` mode.

## What survives

- `/workspace`: a host bind mount, including `.git`, branch refs and objects.
- `/home/node`: named volume `rush-delivery-dev-node-home` for the developer's home, private tools and long-lived linked worktrees. Never place the only copy of a worktree under a container's `/tmp`. Do not clone a nested checkout into the consumer source tree to make it persistent.
- The previous `/root` volume is **not mounted** into the new session and is **not deleted**. Use normal login/setup for tools that require it; do not copy credentials wholesale. Editor sessions and their in-memory context are not Git data.
- `/tmp` and the container writable layer are disposable. Git commits survive there **only** when the shared Git object store is elsewhere. Uncommitted and ignored files require a separate copy.

## Before the first rebuild: bring the editor profile across

For the December root-to-node migration, **do this before opening the new container**. Finish active work, close all Stable and Insiders windows connected to this checkout and stop any other writers using either home volume. Keep them closed throughout the copy. In a **host terminal**, from the main checkout, as the same regular Linux user that owns the rootless Podman service, run:

```bash
bash .devcontainer/scripts/migrate-editor-home.sh
```

The helper requires the two existing named volumes and the previously verified local devcontainer image. It uses no network, socket, source checkout or registry login inside the copy container. The old volume is read-only; the new files are written as `node`. If a volume is in use, the command prints the container IDs and stops. Inspect them on the host with `podman ps`; if the old devcontainer is still running after all its windows closed, stop **that container only** with `podman stop <confirmed-id>` and rerun. Do not stop unrelated containers. A missing image, an unexpected history format or a pre-existing destination profile is a stop condition; do not delete a volume to force a retry. If interrupted during final moves, retain both volumes and inspect the new profile and private staging directory before retrying.

The copy includes active remote extensions from each channel's install index, machine and user settings, keybindings and snippets when present, and local Codex conversation files, session index and conversation databases. It adjusts the extension and thread indexes for the new home and the four saved worktrees, without rewriting the original conversation text. Active editor processes, host-side VS Code preferences, local edit history, extension-specific private storage, credentials, historical tool configuration and logs are outside this migration. Sign in again if prompted. Transcripts and settings are **private**: any sensitive text already embedded in them remains there. Do not upload either volume.

On success the command reports the number of verified conversation files and installed extension entries. Rebuild without deleting volumes, reopen the same `/workspace`, check **Extensions: Installed** in the remote window and check one remote setting. In Codex, open this thread **and one older thread** and confirm their messages load. If anything is missing, keep both volumes and the counts; the old profile remains the recovery copy. Reopening stored history is not the same as resuming an interrupted process.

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
