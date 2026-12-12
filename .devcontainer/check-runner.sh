#!/usr/bin/env bash
# Read-only preflight, before yarn or Dagger can touch a mis-mapped checkout.
set -euo pipefail
fail() { printf 'Devcontainer preflight: %s\n' "$1" >&2; exit 1; }

[[ $(id -u):$(id -g) == 1000:1000 && ${HOME} == /home/node && -w /home/node ]] ||
	fail 'expected node (1000:1000) and a writable /home/node'
[[ $(sudo -n id -u) == 0 ]] || fail 'node needs passwordless sudo'
[[ -O /workspace && -w /workspace && -w /workspace/.git ]] ||
	fail 'check the rootless Podman keep-id mapping and host ownership; do not recursively chown /workspace'
git -C /workspace rev-parse --verify HEAD >/dev/null || fail 'cannot read the checkout as node'
[[ -r /sys/fs/cgroup/pids.max ]] || fail 'expected a cgroup v2 PID budget'
read -r limit </sys/fs/cgroup/pids.max
[[ ${limit} =~ ^[0-9]+$ && ${limit} -ge 8192 ]] || fail 'expected pids.max of at least 8192'
[[ -S /run/host-user-runtime/podman/podman.sock ]] || fail 'expected the explicit host Podman API socket'
docker version --format '{{.Server.Version}}' >/dev/null || fail 'the configured engine must be reachable without sudo'
printf 'Devcontainer ready: node, writable checkout, passwordless sudo, PID budget %s and engine API.\n' "${limit}"
