#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
root="$(cd -- "${script_dir}/../.." && pwd -P)"
mode="${1:-baseline}"
if [[ $# -gt 1 || (${mode} != baseline && ${mode} != client-baseline && ${mode} != opt-in) ]]; then
	printf 'Usage: %s [baseline|client-baseline|opt-in]\n' "${0##*/}" >&2
	exit 2
fi

scratch="$(mktemp -d /tmp/rd-package-only-baseline.XXXXXXXX)"
trap 'find "${scratch}" -depth -delete' EXIT
tag=v0.10.2
if [[ ${mode} == client-baseline ]]; then
	tag=v0.10.0
fi
sha="$(git -C "${root}" rev-parse --verify "${tag}^{commit}")"
example=examples/oci-application-image-rush-repo
mkdir -- "${scratch}/fixture"
git -C "${root}" archive "${tag}" "${example}" |
	tar -x --strip-components=2 -C "${scratch}/fixture"

run_package() {
	local module="$1" output="$2"
	NO_COLOR=1 DAGGER_NO_NAG=1 dagger --progress=plain -m "${module}" \
		call build-and-package-deploy-targets \
		--repo="${scratch}/fixture" --ci-plan-file="${scratch}/fixture/ci/oci-plan.json" \
		--git-sha="${sha}" --dry-run=true --application-image-provider=off \
		export --path="${output}"
}

verify_managed_output() {
	node "${script_dir}/verify-oci-example-dry-run.mjs" "$1" "${sha}"
}

if [[ ${mode} == opt-in ]]; then
	node "${script_dir}/build-oci-v081-matrix-fixture.mjs" \
		mixed-package-only-opt-in "${scratch}/fixture"
	run_package "${root}" "${scratch}/opt-in-output"
	verify_managed_output "${scratch}/opt-in-output"
	exit
fi

mkdir -- "${scratch}/module"
git -C "${root}" archive "${tag}" | tar -x -C "${scratch}/module"
run_package "${scratch}/module" "${scratch}/control-output"
verify_managed_output "${scratch}/control-output"

node "${script_dir}/build-oci-v081-matrix-fixture.mjs" \
	mixed-package-only-baseline "${scratch}/fixture"
expected='Package target metadata ".dagger/package/targets/matrix-worker.yaml" is not referenced by services mesh.'
# run_package returns the status of its single Dagger invocation.
# shellcheck disable=SC2310
if run_package "${scratch}/module" "${scratch}/orphan-output" >"${scratch}/orphan.log" 2>&1; then
	printf 'Expected the unmarked Package target to fail metadata validation.\n' >&2
	exit 1
fi
if ! grep -Fq -- "${expected}" "${scratch}/orphan.log" || [[ -e ${scratch}/orphan-output ]]; then
	tail -n 40 "${scratch}/orphan.log" >&2
	printf 'The mixed fixture did not fail as an orphan before export.\n' >&2
	exit 1
fi
printf 'Baseline %s (%s): managed control passed; unmarked OCI target rejected:\n%s\n' \
	"${tag}" "${sha}" "${expected}"
