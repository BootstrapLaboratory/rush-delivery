#!/usr/bin/env bash
# Compatibility for the previous handoff: no arguments now means preview.
set -euo pipefail
MODULE_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
exec bash "$MODULE_DIR/migrate-home.sh" "$@"
