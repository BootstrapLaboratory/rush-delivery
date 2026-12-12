#!/usr/bin/env bash
# One-time, host-side operation. Close editors and stop both home users first.
set -euo pipefail
MODULE_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
old=rush-delivery_devcontainer_home
new=rush-delivery-dev-node-home
image=sha256:a94a21a40c6d50b12bc1fd40f91731081fef27d3e431080e0419645163b5bc17
case "$#:${1:---dry-run}" in
  0:--dry-run|1:--dry-run) mode=--dry-run; access=ro ;;
  1:--apply) mode=--apply; access=rw ;;
  *) echo 'Usage: bash migrate-home.sh [--dry-run | --apply]' >&2; exit 2 ;;
esac
[[ $(id -u) != 0 && $(podman info --format '{{.Host.Security.Rootless}}') == true ]] ||
  { echo 'Run on the original Linux host as its regular rootless Podman user.' >&2; exit 1; }
for volume in "$old" "$new"; do
  podman volume exists "$volume" || { echo "Missing required volume: $volume" >&2; exit 1; }
  active="$(podman ps -q --filter "volume=$volume")"
  [[ -z "$active" ]] || {
    echo "Volume $volume is in use. Close the editor, inspect these containers and stop their writers first: $active" >&2
    exit 1
  }
done
podman image exists "$image" || { echo 'The verified local devcontainer image is missing; stop and review.' >&2; exit 1; }
exec podman run --name rush-delivery-offline-editor-migration --rm -i \
  --pull=never --network=none --read-only --tmpfs /tmp:rw,noexec,nosuid,nodev,size=512m,mode=1777 \
  --cap-drop=ALL --security-opt=no-new-privileges \
  --security-opt=label=disable --userns=keep-id:uid=1000,gid=1000 --user=1000:1000 \
  -v "$old:/old:ro,nocopy" -v "$new:/new:$access,nocopy" \
  --entrypoint python3 "$image" -IB - "$mode" < "$MODULE_DIR/migrate_home.py"
