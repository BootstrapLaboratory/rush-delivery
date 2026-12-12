#!/usr/bin/env bash
# Two independent imports: the framework module here, consumer in run-local-source-engine.sh.
set -euo pipefail
dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
source "${dir}/lib/candidate-engine.sh"
rd_require_candidate
source "${dir}/lib/oci-local-source.sh"
stage="$(mktemp -d)"
trap 'find "${stage}" -depth -delete' EXIT
cd "${stage}"
git init -q
oci_local_copy_module "${dir}/../.." "${stage}"
printf '/.env\n' > .gitignore
printf 'RD_BOUNDARY_SENTINEL=PRIVATE-FIXTURE-ONLY\n' > .env
touch src/rd-untracked-fixture.ts
git check-ignore -q .env
# Exercise the real generated dispatcher without changing its signatures.
node --input-type=module <<'JS'
import fs from "node:fs";
const name = "src/index.ts", source = fs.readFileSync(name, "utf8");
const before = 'return "rush-delivery ready";';
if (source.split(before).length !== 2) throw Error("Unexpected ping fixture");
fs.writeFileSync(name, 'import { existsSync } from "node:fs";\n' + source.replace(before,
  'return JSON.stringify([existsSync(".env"), existsSync("src/rd-untracked-fixture.ts"), existsSync("src/application-images/assess-scan-file.mjs")]);'));
JS
dagger --progress=plain -m . call ping >result 2>private-log || { printf 'Module boundary ping failed.\n' >&2; exit 1; }
rd_check_handshake private-log
[[ $(<result) == '[false,false,true]' ]]
if grep -Fq 'PRIVATE-FIXTURE-ONLY' result private-log; then exit 1; fi
printf '%s\n' 'Module runtime excluded ignored and untracked markers, retained required helper.'
