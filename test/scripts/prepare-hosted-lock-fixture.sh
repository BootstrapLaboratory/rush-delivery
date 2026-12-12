#!/usr/bin/env bash
# Generate a tiny, public-only consumer. No remote writes or credentials.
set -euo pipefail
root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
destination="${1:?supply a new directory outside the framework checkout}"
mkdir -m 700 -- "$destination"
cd -- "$destination"
export LC_ALL=C GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=Fixture GIT_AUTHOR_EMAIL=fixture@example.invalid GIT_AUTHOR_DATE=2000-01-01T00:00:00Z
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL" GIT_COMMITTER_DATE="$GIT_AUTHOR_DATE"
git init -q --template= --object-format=sha1 -b fixture
git -C "$root" archive HEAD:examples/oci-application-image-rush-repo | tar -xf -
cp "$root/test/fixtures/hosted-lock/check-tag.mjs" apps/control-plane-api/scripts/
sed -i '1i import "./check-tag.mjs";' apps/control-plane-api/scripts/build.mjs
git add --all
git commit -qm base
git tag rd-lock-fixture-base
printf '%s\n' '[["version","2"]]' >dagger.lock
git add dagger.lock
git commit -qm 'valid lock missing an exercised pin'
git tag rd-lock-fixture-drift
# The beta serializer does not terminate the last record with a newline.
node -e 'const fs=require("node:fs"); fs.writeFileSync("dagger.lock",fs.readFileSync(process.argv[1],"utf8").trimEnd())' "$root/test/fixtures/hosted-lock/complete.lock"
git add dagger.lock
git commit -qm 'pin managed preparation'
git tag rd-lock-fixture-complete
git rev-parse rd-lock-fixture-drift rd-lock-fixture-complete
