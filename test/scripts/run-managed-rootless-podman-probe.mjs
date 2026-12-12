// Phase 3 prerequisite, NOT a provider. No host files, sockets or credentials.
import { randomUUID } from "node:crypto";
import { connection, dag } from "../../clients/dagger/core.js";

const image =
  "quay.io/podman/stable@sha256:3c692f6ec1adc26503f4d394f81d0e64ec3eefbfab97c3c02f990430354f165f";
const probe = `set -eu
umask 077
test "$(id -u):$(id -g)" = 1000:1000
test ! -S /var/run/docker.sock
test ! -S /run/podman/podman.sock
if printenv DOCKER_HOST >/dev/null || printenv CONTAINER_HOST >/dev/null; then exit 1; fi
grep -q '^podman:' /etc/subuid
grep -q '^podman:' /etc/subgid
dir=$(mktemp -d)
export XDG_RUNTIME_DIR="$dir/runtime"
mkdir "$XDG_RUNTIME_DIR" "$dir/graph" "$dir/runroot"
test -z "$(ls -A "$dir/graph")"
printf 'preflight: uid=1000 gid=1000 fresh graph and runroot; '
podman --version
# VFS avoids requiring a nested overlay mount or a FUSE device. Bind only
# to our own mode-0700 directory, and bound the lifetime of the daemon.
sock="$XDG_RUNTIME_DIR/podman.sock"
timeout -k 2 20 podman --root "$dir/graph" --runroot "$dir/runroot" \
  --storage-driver vfs system service --time=0 "unix://$sock" >"$dir/log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || :; wait "$pid" 2>/dev/null || :' EXIT
for ((i=0;i<50;i++)); do
  if [ -S "$sock" ] && [ "$(curl --noproxy '*' -fsS --max-time 1 --unix-socket "$sock" http://localhost/_ping 2>/dev/null)" = OK ]; then
    test "$(curl --noproxy '*' -fsS --max-time 2 --unix-socket "$sock" http://localhost/images/json)" = '[]'
    echo READY_EMPTY_LOCAL_API
    exit 0
  fi
  kill -0 "$pid" 2>/dev/null || break
  sleep .2
done
if ! kill -0 "$pid" 2>/dev/null; then
  rc=0; wait "$pid" || rc=$?
  printf 'service exited %d before a successful ping\\n' "$rc"
  if grep -qi 'cannot clone: Operation not permitted' "$dir/log" && grep -qi 'cannot re-exec' "$dir/log"; then
    echo REFUSED_CLONE_REEXEC
    exit 42
  fi
fi
echo NO_CONFIRMED_API
exit 1`;

try {
  await connection(async () => {
    if ((await dag.version()) !== "v0.21.12") throw new Error();
    const result = await dag
      .container({ platform: "linux/amd64" })
      .from(image)
      .withUser("podman")
      .withEnvVariable("HOME", "/home/podman")
      .withEnvVariable("RD_ATTEMPT", randomUUID())
      .withExec(["bash", "-c", probe], { expect: "ANY" })
      .sync();
    // The shell emits only fixed states, version and numeric exit status.
    process.stdout.write(await result.stdout());
    process.exitCode = await result.exitCode();
  });
} catch {
  console.error("Podman probe infrastructure/preflight failure");
  process.exitCode = 1;
}
