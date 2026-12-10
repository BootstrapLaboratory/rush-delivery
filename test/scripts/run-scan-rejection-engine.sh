#!/usr/bin/env bash
# Deterministic scanner output in a disposable module copy; no production
# metadata switch, real registry credentials, or registry mutation is needed.
set -euo pipefail
umask 077
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd -- "${script_dir}/../.." && pwd)"
tmp="$(mktemp -d /tmp/rd-grype-test.XXXXXXXX)"
if [[ ${1-} != --prepare-action ]]; then
	trap 'find "${tmp}" -depth -delete' EXIT
fi
mkdir "${tmp}/module" "${tmp}/consumer"
git -C "${root}" archive HEAD | tar -xf - -C "${tmp}/module"
cp -a "${tmp}/module/examples/oci-application-image-rush-repo/." "${tmp}/consumer/"
fixture="${tmp}/consumer"
git -C "${fixture}" init -q
git -C "${fixture}" add .
git -C "${fixture}" -c user.name=Fixture -c user.email=fixture@example.invalid commit -qm fixture
sha="$(git -C "${fixture}" rev-parse HEAD)"
module="${tmp}/module"
export SCAN_FIXTURE_MODULE="${module}"
node --input-type=module <<'JS'
import {readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
const root=process.env.SCAN_FIXTURE_MODULE;
const path=join(root,"src/application-images/package-image.ts");
const source=readFileSync(path,"utf8");
const boundary=".from(GRYPE_IMAGE)";
if(source.split(boundary).length!==2) throw Error("scanner image factory changed");
writeFileSync(path,source.replace(boundary,
  '.from(EVIDENCE_HELPER).withFile("/grype", dag.currentModule().source().file("test/scripts/fixture-grype.sh"), {permissions:0o755}).withMountedFile("/fixture-report", repo.file("ci/fixture-report.json")).withMountedFile("/fixture-mode", repo.file("ci/fixture-mode"))'));
const bytes='{"matches":[{"vulnerability":{"id":"fixture-sensitive-id","severity":"High"}},{"vulnerability":{"id":"fixture-unrated","severity":"Unknown"}}]}\n';
writeFileSync(join(root,"../consumer/ci/fixture-report.json"),bytes);
writeFileSync(join(root,"../consumer/ci/fixture-mode"),"policy");
JS
cosign='ghcr.io/sigstore/cosign/cosign@sha256:d91bc4e7e95e8d2f549c747a72dc174f90579e410a1695f57f686674f84ce849'
export RD_TEST_COSIGN_PASSWORD="test-only-${RANDOM}-${RANDOM}"
dagger --no-mod --silent -c "container | from ${cosign} | with-secret-variable COSIGN_PASSWORD \$(secret env://RD_TEST_COSIGN_PASSWORD) | with-workdir /keys | with-exec --args=/ko-app/cosign,generate-key-pair,--output-key-prefix,/keys/cosign | directory /keys | export ${tmp}/keys" >/dev/null
private_key="$(awk '{printf "%s\\n", $0}' "${tmp}/keys/cosign.key")"
public_key="$(awk '{printf "%s\\n", $0}' "${tmp}/keys/cosign.pub")"
{
	printf 'RD_OCI_GHCR_USERNAME=fixture-user\nRD_OCI_GHCR_TOKEN=fixture-token\n'
	printf 'RD_OCI_COSIGN_PASSWORD=%s\n' "${RD_TEST_COSIGN_PASSWORD}"
	printf 'RD_OCI_COSIGN_PRIVATE_KEY=%s\n' "${private_key}"
	printf 'RD_OCI_COSIGN_PUBLIC_KEY=%s\n' "${public_key}"
} >"${tmp}/deploy.env"
unset RD_TEST_COSIGN_PASSWORD
if [[ ${1-} == --prepare-action ]]; then
	printf 'fixture=%s\nmodule=%s\nsha=%s\nprotected=%s\nroot=%s\n' "${fixture}" "${module}" "${sha}" "${tmp}/deploy.env" "${tmp}" >>"${GITHUB_OUTPUT:?}"
	exit 0
fi
launcher="${RD_TEST_LAUNCHER:-${root}/github-action/rush-delivery-local}"
dagger --silent -m "${module}" call build-deploy-targets --repo="${fixture}" \
	--ci-plan-file="${fixture}/ci/oci-plan.json" --dry-run=false export --path="${tmp}/built" >/dev/null
test -f "${tmp}/built/apps/control-plane-api/dist/payload.txt"
for entry in package-deploy-targets build-and-package-deploy-targets workflow; do
	mkdir "${tmp}/${entry}"
	input_repo="${fixture}"
	if [[ ${entry} == package-deploy-targets ]]; then input_repo="${tmp}/built"; fi
	args=(--repo="${input_repo}" --dry-run=false --git-sha="${sha}" --application-image-provider=ghcr --deploy-env-file="${tmp}/deploy.env")
	if [[ ${entry} == workflow ]]; then
		args+=(--force-targets-json='["control-plane-api"]' --event-name=workflow_dispatch)
	else
		args+=(--ci-plan-file="${input_repo}/ci/oci-plan.json")
	fi
	status=0
	# Socket expansion belongs to the wrapped child after the listener starts.
	# shellcheck disable=SC2016
	if [[ ${entry} == workflow ]]; then
		DAGGER_PROGRESS=logs RUSH_DELIVERY_EVIDENCE_ROOT="${tmp}/${entry}" "${launcher}" --repo="${fixture}" --module="${module}" -- workflow \
			"${args[@]:1}" >"${tmp}/log" 2>&1 || status=$?
	else
		RUSH_DELIVERY_EVIDENCE_ROOT="${tmp}/${entry}" "${launcher}" --with-scan-evidence "${input_repo}" \
			bash -c 'exec dagger --progress=logs -m "$1" call "$2" "${@:3}" --scan-evidence-socket="${RUSH_DELIVERY_SCAN_EVIDENCE_SOCKET}"' \
			bash "${module}" "${entry}" "${args[@]}" >"${tmp}/log" 2>&1 || status=$?
	fi
	scans="$(grep -c 'SCAN_FIXTURE_EVALUATED' "${tmp}/log" || true)"
	if ((status == 0)) || ! grep -Fq 'Private Grype evidence: retained' "${tmp}/log" ||
		! grep -Fq 'critical=0 high=1 medium=0 low=0 negligible=0 unknown=1' "${tmp}/log" ||
		grep -Eq 'fixture-sensitive-id|OCI publication boundary crossed' "${tmp}/log" ||
		[[ ${scans} != 1 ]]; then
		printf 'Private rejection regression failed: %s\n' "${entry}" >&2
		exit 1
	fi
	files=("${tmp}/${entry}"/rd-scan.*/control-plane-api.grype.json)
	[[ ${#files[@]} == 1 && -f ${files[0]} ]]
	cmp -s "${fixture}/ci/fixture-report.json" "${files[0]}"
	mode="$(stat -c '%a' "${files[0]}")"
	[[ ${mode} == 600 ]]
	printf 'Verified one rejected scan, private byte identity and no publication: %s\n' "${entry}"
done

fixture="${tmp}/built"
for scenario in partial missing malformed unrecognized unknown-only sink-failure threshold oversized helper-failure; do
	printf '%s' "${scenario}" >"${fixture}/ci/fixture-mode"
	printf '%s' '{"fixture-sensitive-id":' >"${fixture}/ci/fixture-report.json"
	if [[ ${scenario} == threshold ]]; then
		printf '%s\n' '{"matches":[{"vulnerability":{"id":"fixture-sensitive-id","severity":"High"}},{"vulnerability":{"id":"fixture-unrated","severity":"Unknown"}}]}' >"${fixture}/ci/fixture-report.json"
	elif [[ ${scenario} == oversized ]]; then
		truncate -s 67108865 "${fixture}/ci/fixture-report.json"
	elif [[ ${scenario} == unknown-only ]]; then
		printf '%s\n' '{"matches":[{"vulnerability":{"id":"fixture-sensitive-id","severity":"Unknown"}}]}' >"${fixture}/ci/fixture-report.json"
	elif [[ ${scenario} == unrecognized ]]; then
		printf '%s\n' '{"matches":[{"vulnerability":{"id":"fixture-sensitive-id","severity":"unexpected-rating"}}]}' >"${fixture}/ci/fixture-report.json"
	elif [[ ${scenario} == helper-failure ]]; then
		printf '%s\n' '{"matches":[]}' >"${fixture}/ci/fixture-report.json"
		mv -- "${module}/src/application-images/assess-scan-file.mjs" "${tmp}/held-assessment.mjs"
	fi
	mkdir "${tmp}/${scenario}"
	args=(--repo="${fixture}" --ci-plan-file="${fixture}/ci/oci-plan.json" --dry-run=false --git-sha="${sha}" --application-image-provider=ghcr --deploy-env-file="${tmp}/deploy.env")
	status=0
	# The child needs the socket path created by the launcher.
	# shellcheck disable=SC2016
	RUSH_DELIVERY_EVIDENCE_ROOT="${tmp}/${scenario}" "${root}/github-action/rush-delivery-local" --with-scan-evidence "${fixture}" \
		bash -c 'if [[ $1 == sink-failure ]]; then mkdir -- "${RUSH_DELIVERY_SCAN_EVIDENCE_DIR}/control-plane-api.grype.json"; fi; exec dagger --progress=logs -m "$2" call package-deploy-targets "${@:3}" --scan-evidence-socket="${RUSH_DELIVERY_SCAN_EVIDENCE_SOCKET}"' \
		bash "${scenario}" "${module}" "${args[@]}" >"${tmp}/log" 2>&1 || status=$?
	reason='Grype scanner output validation'
	retention=retained
	case "${scenario}" in
	partial) reason='Grype scan execution' ;;
	missing)
		reason='Grype scan execution'
		retention=no-report
		;;
	sink-failure | oversized) retention='retention-failed' ;;
	threshold) reason='Grype scanner severity threshold and Grype vulnerability policy' ;;
	unknown-only) reason='Grype vulnerability policy' ;;
	helper-failure) reason='Grype assessment helper execution' ;;
	*) ;;
	esac
	((status != 0))
	grep -Fq "failed during ${reason}." "${tmp}/log"
	grep -Fq "Private Grype evidence: ${retention}" "${tmp}/log"
	if grep -Eq 'fixture-sensitive-id|OCI publication boundary crossed' "${tmp}/log"; then exit 1; fi
	if [[ ${scenario} == threshold ]]; then
		grep -Fq 'critical=0 high=1 medium=0 low=0 negligible=0 unknown=1' "${tmp}/log"
	elif [[ ${scenario} == unknown-only ]]; then
		grep -Fq 'critical=0 high=0 medium=0 low=0 negligible=0 unknown=1' "${tmp}/log"
	elif grep -Eq 'critical=[0-9]' "${tmp}/log"; then exit 1; fi
	if [[ ${retention} == retained ]]; then
		files=("${tmp}/${scenario}"/rd-scan.*/control-plane-api.grype.json)
		cmp -s "${fixture}/ci/fixture-report.json" "${files[0]}"
	fi
	if [[ ${scenario} == helper-failure ]]; then
		mv -- "${tmp}/held-assessment.mjs" "${module}/src/application-images/assess-scan-file.mjs"
	fi
	printf 'Verified fail-closed classification and private retention: %s\n' "${scenario}"
done

node "${script_dir}/check-large-scan-handoff.mjs" "${module}" "${fixture}" "${sha}"
