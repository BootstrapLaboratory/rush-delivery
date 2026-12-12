#!/usr/bin/env bash
# Maintainer-only: build and scan the canonical fixture, with no finalization.
set -euo pipefail
umask 077
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
root="$(cd -- "${script_dir}/../.." && pwd -P)"
# shellcheck source=test/scripts/lib/oci-acceptance.sh
source "${script_dir}/lib/oci-acceptance.sh"
# shellcheck source=test/scripts/lib/oci-local-source.sh
source "${script_dir}/lib/oci-local-source.sh"

pin="v$(sed -n 's/^ARG DAGGER_VERSION=//p' "${root}/.devcontainer/Dockerfile")"
if ! version="$(dagger version)" || [[ $(awk '$1=="version:" {print $2}' <<<"${version}") != "${pin}" ]]; then
	printf 'Local OCI preparation requires the project Dagger CLI %s.\n' "${pin}" >&2
	exit 1
fi

scratch="$(mktemp -d /tmp/rd-oci-prep.XXXXXXXX)"
trap 'find "${scratch}" -depth -delete' EXIT
module="${scratch}/module"
fixture="${scratch}/fixture"
example=examples/oci-application-image-rush-repo
mkdir -- "${module}" "${fixture}"
# Import tracked inputs from the worktree (including unstaged edits), not
# developer credentials, ignored dependencies, or stale generated artifacts.
oci_local_copy_module "${root}" "${module}"
git -C "${root}" ls-files -z -- "${example}" |
	tar -C "${root}" --null -T - -cf - | tar -C "${fixture}" --strip-components=2 -xf -
cp -- "${root}/test/fixtures/oci-preparation/index.ts.template" "${module}/src/index.ts"
# The adapter replaces the module's public methods; refresh its dispatch table.
(cd "${module}" && git init -q && DAGGER_NO_NAG=1 dagger --silent generate --require-load --auto-apply)

run_preparation() {
	local label="$1" target="$2" status=0 detail
	shift 2
	printf 'Running Rush build, Syft, Grype and scan policy (%s)...\n' "${label}"
	NO_COLOR=1 DAGGER_NO_NAG=1 timeout --kill-after=10s 600s \
		dagger --progress=logs -m "${module}" call check-preparation --repo="${fixture}" "$@" \
		>"${scratch}/result" 2>"${scratch}/private.log" || status=$?
	if ((status != 0)); then
		detail="$(oci_acceptance_preparation_detail "${scratch}/private.log" "${status}")"
		printf 'Local OCI preparation failed (%s): %s (exit %d).\n' "${label}" "${detail}" "${status}" >&2
		exit "${status}"
	fi
	local marker
	marker=$(<"${scratch}/result")
	if [[ ${marker} != "rush-delivery OCI preparation passed; engine=${pin}; targets=${target}" && ${marker} != "rush-delivery OCI preparation passed; engine=${pin}+1a5c6d85; targets=${target}" ]]; then
		printf 'Local OCI preparation returned no verified success marker for engine %s.\n' "${pin}" >&2
		exit 1
	fi
	printf 'OCI preparation passed (%s): SPDX and Grype report validated; policy passed. Nothing published.\n' "${label}"
}

node "${script_dir}/build-oci-v081-matrix-fixture.mjs" mixed-package-only-opt-in "${fixture}"
# Use one Dagger session so layer garbage collection between CLI calls cannot
# evict the Grype database between the managed and package-only scans.
run_preparation mixed control-plane-api,matrix-worker --targets-json='["matrix-worker"]'
