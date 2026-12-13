#!/usr/bin/env bash
set -euo pipefail

dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
source "${dir}/lib/candidate-engine.sh"
rd_require_candidate
root="$(cd -- "${dir}/../.." && pwd -P)"
sha="$(git -C "${root}" rev-parse HEAD)"
if [[ $# == 1 && $1 == --local ]]; then
	module="${root}"
elif [[ $# == 0 && ${RELEASE_SMOKE_EXPECTED_SHA-} == "${sha}" &&
	(${RELEASE_SMOKE_REF-} == "${sha}" || ${RELEASE_SMOKE_REF-} =~ ^v[0-9]+\.[0-9]+\.[0-9]+$) ]]; then
	module="github.com/BootstrapLaboratory/rush-delivery@${RELEASE_SMOKE_REF}"
	if [[ ${RELEASE_SMOKE_REF} != "${sha}" ]]; then
		tag_sha="$(git -C "${root}" rev-parse --verify "refs/tags/${RELEASE_SMOKE_REF}^{commit}")"
		[[ ${tag_sha} == "${sha}" ]] || exit 2
	fi
else
	printf 'Expected an exact checked-out release SHA or its release tag.\n' >&2
	exit 2
fi
scratch="$(mktemp -d /tmp/rd-package-only-smoke.XXXXXXXX)"
trap 'find "${scratch}" -depth -delete' EXIT
fixture="${scratch}/consumer"
mkdir "${fixture}"
git -C "${root}" archive "${sha}:examples/oci-application-image-rush-repo" | tar -xf - -C "${fixture}"
node "${dir}/build-oci-v081-matrix-fixture.mjs" mixed-package-only-opt-in "${fixture}"
# The explicit API does not activate a framework Rush cache provider.
find "${fixture}/.dagger/rush-cache/providers.yaml" -maxdepth 0 -type f -delete
git -C "${fixture}" init -q
git -C "${fixture}" add .
git -C "${fixture}" -c user.email=smoke@invalid.example -c user.name=smoke commit -qm fixture
revision="$(git -C "${fixture}" rev-parse HEAD)"
out="${scratch}/planned"
cd "${fixture}"
DAGGER_NO_NAG=1 timeout --kill-after=10s 600s dagger --silent -m "${module}" \
	call build-and-package-oci-artifacts --repo="${fixture}" --git-sha="${revision}" \
	--targets-json='["matrix-worker"]' --application-image-provider=off --dry-run=true export --path="${out}"
node "${dir}/verify-oci-example-dry-run.mjs" "${out}" "${revision}" matrix-worker
bash "${dir}/assert-package-only-deploy-refusal.sh" "${module}" "${out}" "${revision}" matrix-worker "${scratch}/refusal.log"
printf 'Package-only consumer smoke passed.\n'
