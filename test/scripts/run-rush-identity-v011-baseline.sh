#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
root="$(cd -- "${script_dir}/../.." && pwd -P)"
tag=v0.11.0
baseline="$(git -C "${root}" rev-parse --verify "refs/tags/${tag}^{commit}")"
[[ ${baseline} == 91e60f74d2dc3c10d0838325003db1ac77121df3 ]]
scratch="$(mktemp -d /tmp/rd-rush-identity-baseline.XXXXXXXX)"
trap 'find "${scratch}" -depth -delete' EXIT
fixture="${scratch}/consumer"
module="${scratch}/module"
mkdir -- "${fixture}" "${module}"
git -C "${root}" archive "${tag}" | tar -xf - -C "${module}"
git -C "${root}" archive "${tag}:examples/oci-application-image-rush-repo" |
	tar -xf - -C "${fixture}"
node "${module}/test/scripts/build-oci-v081-matrix-fixture.mjs" mixed-package-only-opt-in "${fixture}"
probe="${script_dir}/../fixtures/rush-execution-identity-probe.mjs"
cp -- "${probe}" "${fixture}/apps/matrix-worker/scripts/rush-execution-identity-probe.mjs"
npm --prefix "${fixture}/apps/matrix-worker" pkg set \
	'scripts.test=node scripts/build.mjs --check && node scripts/rush-execution-identity-probe.mjs'
git -C "${fixture}" init -q
git -C "${fixture}" add .
git -C "${fixture}" -c user.email=baseline@invalid.example -c user.name=baseline commit -qm fixture
revision="$(git -C "${fixture}" rev-parse HEAD)"

run_dagger() {
	NO_COLOR=1 DAGGER_NO_NAG=1 timeout --kill-after=5s 600s dagger --progress=plain "$@"
}

# Keep engine diagnostics private on successful runs. The fixture contains no secrets.
run_dagger -m "${module}" call ping >"${scratch}/ping.log" 2>&1 || {
	tail -n 40 "${scratch}/ping.log" >&2
	exit 1
}
grep -Em1 'client-version=v0\.21\.12 server-version=v0\.21\.12' "${scratch}/ping.log"
grep -Fx 'rush-delivery ready' "${scratch}/ping.log"

run_dagger -m "${module}" call build-and-package-deploy-targets \
	--repo="${fixture}" --ci-plan-file="${fixture}/ci/oci-plan.json" \
	--git-sha="${revision}" --application-image-provider=off --dry-run=true \
	export --path="${scratch}/managed" >"${scratch}/managed.log" 2>&1 || {
	tail -n 40 "${scratch}/managed.log" >&2
	exit 1
}
node "${module}/test/scripts/verify-oci-example-dry-run.mjs" "${scratch}/managed" "${revision}"

if run_dagger -m "${module}" call build-and-package-oci-artifacts \
	--repo="${fixture}" --targets-json='["matrix-worker"]' \
	--git-sha="${revision}" --application-image-provider=off --dry-run=true \
	export --path="${scratch}/worker" >"${scratch}/worker.log" 2>&1; then
	printf 'Expected v0.11.0 to fail the worker identity probe.\n' >&2
	exit 1
fi
if [[ -e ${scratch}/worker ]] || ! grep -m1 -F \
	'RD_RUSH_IDENTITY_DENIED euid=0 egid=0 temp_uid=0 temp_gid=0' "${scratch}/worker.log"; then
	tail -n 40 "${scratch}/worker.log" >&2
	printf 'The explicit call failed outside the baseline identity assertion.\n' >&2
	exit 1
fi

# Independent positive control on the same engine, not a feature of Rush Delivery.
run_dagger core container from \
	--address=node:24-bookworm-slim@sha256:65932751ed4073ed02f5c04e494e4b2572a891b7dbea0568a863dc80341bf848 \
	with-file --path=/identity-probe.mjs --source="${probe}" \
	with-user --name=1001:1001 with-exec --args=node,/identity-probe.mjs stdout \
	>"${scratch}/nonroot.log" 2>&1 || {
	tail -n 40 "${scratch}/nonroot.log" >&2
	exit 1
}
grep -Fx 'RD_RUSH_IDENTITY_OK euid=1001 egid=1001 temp_uid=1001 temp_gid=1001' "${scratch}/nonroot.log"
printf 'Rush identity baseline %s (%s) passed; consumer fixture %s.\n' "${tag}" "${baseline}" "${revision}"
