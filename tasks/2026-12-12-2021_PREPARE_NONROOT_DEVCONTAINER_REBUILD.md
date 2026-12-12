# Prepare the local maintainer devcontainer for rebuild

Scope: development on the Linux rootless Podman host through its Docker-compatible socket. Do not change project subprocess UIDs, the stable Dagger pin, release workflows or the beta qualification decision.

- [x] Preserve the linked worktrees outside the old container, including dirty and untracked files. Verify contents before relying on the backup. Keep the existing root home volume intact.
- [x] Use a non-root default user with noninteractive sudo, a distinct writable home, an init process and an explicit PID budget. Map the host user to the development user without changing ownership of bind-mounted sources or opening socket permissions.
- [x] Validate configuration and exercise these settings on a disposable container. Document rebuild, local Git worktree repair, rollback and the checks that must run inside the actual rebuilt editor.
- [ ] Operator handoff: rebuild from the main checkout without deleting volumes. From the rebuilt editor, run the [preflight and worktree repair](../.devcontainer/README.md#after-rebuild), confirm the saved branch tip and historical worktree changes. Then resume local phase 5 on the candidate, not on the main checkout.

Pre-rebuild evidence: the old namespace mapped host 1001:1001 to root; the cgroup had a 2048 limit, with over 1700 zombies and sleep as PID 1. Disposable containers using the host's Podman Docker API and existing image passed with node 1000:1000, writable home/checkout/Git objects, passwordless sudo, unprivileged engine access, podman-init and pids.max 8192. The actual editor was not rebuilt. Backup hashes and the two-branch bundle were verified; the new home volume contains the four independent worktree copies and verified beta CLI. The original temporary worktrees were not edited or removed. No workspace chown, socket permission change, push or release.
