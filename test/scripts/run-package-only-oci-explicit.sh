#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
source "${script_dir}/lib/candidate-engine.sh"
rd_require_candidate
root="$(cd -- "${script_dir}/../.." && pwd -P)"
scratch="$(mktemp -d /tmp/rd-package-only-explicit.XXXXXXXX)"
trap 'find "${scratch}" -depth -delete' EXIT
sha="$(git -C "${root}" rev-parse HEAD)"
fixture="${scratch}/fixture"
mkdir -- "${fixture}"
git -C "${root}" archive v0.10.2 examples/oci-application-image-rush-repo |
	tar -x --strip-components=2 -C "${fixture}"
node "${script_dir}/build-oci-v081-matrix-fixture.mjs" mixed-package-only-opt-in "${fixture}"

run_package() {
	local output="$1"
	shift
	NO_COLOR=1 DAGGER_NO_NAG=1 timeout --kill-after=10s 240s dagger --progress=plain -m "${root}" \
		call build-and-package-oci-artifacts --repo="${fixture}" --git-sha="${sha}" \
		"$@" export --path="${output}"
}

reject() {
	local label="$1" expected="$2" stage="$3"
	shift 3
	local output="${scratch}/${label}" log="${scratch}/${label}.log"
	# run_package returns the status of the single Dagger command.
	# shellcheck disable=SC2310
	if run_package "${output}" "$@" >"${log}" 2>&1; then
		printf 'Unexpected success: %s\n' "${label}" >&2
		exit 1
	fi
	if [[ -e ${output} ]] || ! grep -Fq -- "${expected}" "${log}"; then
		tail -n 25 "${log}" >&2
		exit 1
	fi
	if [[ ${stage} == before-build ]] && grep -Eq '\[build\] Rush targets:|OCI publication boundary crossed' "${log}"; then
		printf 'Unexpected Build: %s\n' "${label}" >&2
		exit 1
	fi
	printf 'Verified refusal: %s\n' "${label}"
}

selected='["matrix-worker"]'
run_package "${scratch}/planned" --targets-json="${selected}"
node "${script_dir}/verify-oci-example-dry-run.mjs" "${scratch}/planned" "${sha}" matrix-worker
cmp "${fixture}/apps/matrix-worker/src/payload.txt" "${scratch}/planned/apps/matrix-worker/dist/payload.txt"
[[ ! -e ${scratch}/planned/apps/control-plane-api/dist ]]
if NO_COLOR=1 DAGGER_NO_NAG=1 timeout --kill-after=10s 240s dagger --progress=plain -m "${root}" \
	call deploy-release --repo="${scratch}/planned" --git-sha="${sha}" \
	--package-manifest-file="${scratch}/planned/.dagger/runtime/package-manifest.json" \
	--release-targets-json="${selected}" --dry-run=false >"${scratch}/deploy.log" 2>&1 ||
	! grep -Fq 'Unknown release target "matrix-worker" in services mesh.' "${scratch}/deploy.log" ||
	grep -Fq '[deploy-release] wave ' "${scratch}/deploy.log"; then
	printf 'Expected Deploy to reject the genuine package-only handoff before any wave.\n' >&2
	exit 1
fi
printf 'Verified direct Deploy refusal of the package-only handoff.\n'
reject mixed 'is not a declared package-only OCI target' before-build --targets-json='["matrix-worker","control-plane-api"]'
reject socket 'requires a private scan evidence socket' before-build --targets-json="${selected}" --dry-run=false --application-image-provider=ghcr
reject provider 'requires applicationImageProvider to select a configured provider' before-build --targets-json="${selected}" --dry-run=false

# Test through actual Rush Build: preserve generated project data, but do not
# let a successful lifecycle rewrite validated delivery intent.
cp "${script_dir}/../fixtures/package-only-build-control.mjs" "${fixture}/apps/matrix-worker/scripts/control.mjs"
printf '\nawait import("./control.mjs");\n' >>"${fixture}/apps/matrix-worker/scripts/build.mjs"
reject changed-metadata 'Rush Build changed package-only OCI delivery metadata or scan policy' after-build --targets-json="${selected}"
