#!/usr/bin/env bash
# Live local compatibility check: the harmless Deploy script compares the
# directory artifact to its source. No remote, credentials or registry push.
set -euo pipefail
umask 077

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
source "${script_dir}/lib/candidate-engine.sh"
rd_require_candidate
root="$(cd -- "${script_dir}/../.." && pwd -P)"
scratch="$(mktemp -d /tmp/rd-filesystem-evidence.XXXXXXXX)"
trap 'find "${scratch}" -depth -delete' EXIT
module="${scratch}/module"
launcher="${root}/github-action/rush-delivery-local"
example="examples/oci-application-image-rush-repo"
mkdir -- "${module}"

# Use the working tree, not HEAD: this check must exercise uncommitted fixes.
# Only copy module inputs. Never transfer an entire developer checkout, its
# credentials, ignored dependencies, or untracked contents into the engine.
git -C "${root}" ls-files -z -- dagger-module.toml dagger.toml dagger.lock __dagger.dispatch.ts clients entrypoint package.json tsconfig.json tsconfig.dispatch.json yarn.lock src |
	tar -C "${root}" --null -T - -cf - | tar -C "${module}" -xf -

build_consumer() {
	local kind="$1" fixture="${scratch}/$1"
	mkdir -- "${fixture}"
	git -C "${root}" ls-files -z -- "${example}" |
		tar -C "${root}" --null -T - -cf - | tar -C "${fixture}" --strip-components=2 -xf -
	if [[ ${kind} == mixed ]]; then
		node "${script_dir}/build-oci-v081-matrix-fixture.mjs" live-multi-target-success "${fixture}"
	fi
	node "${script_dir}/build-oci-v081-matrix-fixture.mjs" filesystem "${fixture}"
	if [[ ${kind} == mixed ]]; then
		# The filesystem overlay replaces only control-plane-api. Keep the
		# valid scan policy for its unselected, OCI matrix-worker sibling.
		mkdir -- "${fixture}/.dagger/application-images"
		cp -- "${root}/${example}/.dagger/application-images/grype.yaml" "${fixture}/.dagger/application-images/"
		# A valid named provider is present, but no real registry or
		# credentials are available, even if a future regression selects it.
		sed 's/^    registry: .*/    registry: registry.example.invalid/' \
			"${root}/${example}/.dagger/application-images/providers.yaml" \
			>"${fixture}/.dagger/application-images/providers.yaml"
	fi
	git -C "${fixture}" init -q --template= --initial-branch=main
	git -C "${fixture}" add --force .
	GIT_AUTHOR_DATE=2020-01-01T00:00:00Z GIT_COMMITTER_DATE=2020-01-01T00:00:00Z \
		git -C "${fixture}" -c user.name=Fixture -c user.email=fixture@example.invalid \
		-c commit.gpgSign=false commit -qm fixture
	if [[ ${kind} == mixed ]]; then
		# A push will bootstrap the untagged directory target. The unchanged
		# OCI target already has a deployment tag, so Detect must skip it.
		git -C "${fixture}" -c tag.gpgSign=false tag deploy/prod/matrix-worker
	fi
}

run_workflow() {
	local label="$1" fixture="$2" evidence_parent="$3" policy="$4"
	shift 4
	local sha retained result="${scratch}/${label}.json" log="${scratch}/${label}.log"
	sha="$(git -C "${fixture}" rev-parse HEAD)"
	mkdir -- "${evidence_parent}"
	printf 'Checking live filesystem workflow: %s\n' "${label}"
	if ! DAGGER_PROGRESS=logs RUSH_DELIVERY_EVIDENCE_ROOT="${evidence_parent}" RUNNER_TEMP="${evidence_parent}" \
		"${launcher}" --repo="${fixture}" --module="${module}" --source-import-policy="${policy}" -- workflow \
		--dry-run=false --git-sha="${sha}" --application-image-provider=ghcr "$@" >"${result}" 2>"${log}"; then
		printf 'Filesystem workflow failed: %s\n' "${label}" >&2
		grep -F 'evidence storage must be outside' "${log}" >&2 || true
		return 1
	fi
	node "${script_dir}/verify-oci-v081-acceptance-matrix.mjs" filesystem-deploy "${result}" false
	retained="$(find "${evidence_parent}" -name 'rd-scan.*' -print -quit)"
	if grep -Eq 'Private failed scan evidence \(only retained on rejection\)|scanEvidenceSocket:|OCI publication boundary crossed' "${log}" ||
		[[ -n ${retained} ]]; then
		printf 'Filesystem workflow started OCI evidence recovery: %s\n' "${label}" >&2
		return 1
	fi
}

check_changed_selection() {
	local fixture="${scratch}/mixed" sha probe
	sha="$(git -C "${fixture}" rev-parse HEAD)"
	local -a args=(--repo="${fixture}" --git-sha="${sha}" --event-name=push --dry-run=false --application-image-provider=ghcr)
	probe="$(dagger --silent -m "${module}" call workflow-needs-scan-evidence "${args[@]}")"
	if [[ ${probe} != false ]]; then
		printf '%s\n' 'Expected a filesystem-only probe.' >&2
		return 1
	fi
	# Only alter the disposable fixture: the same SHA now has different
	# deployment tag state. A previously skipped image becomes selected.
	git -C "${fixture}" tag -d deploy/prod/matrix-worker >/dev/null
	if dagger --progress=logs -m "${module}" call workflow "${args[@]}" --require-scan-evidence=true \
		>"${scratch}/changed.log" 2>&1; then
		printf '%s\n' 'Stale probe allowed a live OCI workflow without a socket.' >&2
		return 1
	fi
	if ! grep -Fq 'selected an OCI image without the required scan evidence socket' "${scratch}/changed.log" ||
		grep -Eq 'MATRIX_FILESYSTEM_DEPLOY_OK|OCI publication boundary crossed|\[build\] Rush command:' "${scratch}/changed.log"; then
		printf '%s\n' 'Stale selection did not fail at the expected pre-build guard.' >&2
		return 1
	fi
	printf '%s\n' 'Changed OCI selection failed closed before Build.'
}

check_action_isolation() {
	local fixture="${scratch}/filesystem" nested="${scratch}/filesystem/fixture-runner"
	local manifest="${scratch}/action-prepare.out" attached="${scratch}/action-attach.out"
	local sha probe workflow_file decision unexpected
	sha="$(git -C "${fixture}" rev-parse HEAD)"
	mkdir -- "${nested}"
	touch -- "${nested}/public-marker"
	env -i PATH="${PATH}" RUNNER_TEMP="${nested}" TMPDIR="${scratch}" \
		GITHUB_ACTION_PATH="${root}" GITHUB_WORKSPACE="${fixture}" GITHUB_SHA="${sha}" GITHUB_OUTPUT="${manifest}" \
		INPUT_MODULE="${module}" INPUT_SOURCE_MODE=local_copy INPUT_REPO="${fixture}" INPUT_DOCKER_SOCKET='' \
		INPUT_INCLUDE_GITHUB_ENV=false INPUT_WORKFLOW_ENV='QA_MARKER=synthetic-only' INPUT_DRY_RUN=false \
		INPUT_APPLICATION_IMAGE_PROVIDER=ghcr INPUT_SCAN_EVIDENCE_ROOT="${nested}" "${root}/github-action/prepare-workflow.sh"
	# Read only the single-line script paths emitted by this fixture.
	probe="$(awk '/^probe-args<</ {getline; print; exit}' "${manifest}")"
	workflow_file="$(awk '/^args<</ {getline; print; exit}' "${manifest}")"
	[[ ${probe} == "${scratch}"/rd-inputs.*/dagger-selection && ${workflow_file} == "${probe%/*}/dagger-shell" ]]
	decision="$(dagger --silent -m "${module}" "${probe}")"
	[[ ${decision} == false ]]
	env -i PATH="${PATH}" RD_NEEDS_EVIDENCE="${decision}" GITHUB_OUTPUT="${attached}" INPUT_SCAN_EVIDENCE_ROOT="${nested}" \
		"${root}/github-action/prepare-workflow.sh" --attach-scan-evidence
	[[ ! -s ${attached} ]]
	dagger --silent -m "${module}" "${workflow_file}" >"${scratch}/action-deploy.json"
	node "${script_dir}/verify-oci-v081-acceptance-matrix.mjs" filesystem-deploy "${scratch}/action-deploy.json" false
	unexpected="$(find "${nested}" -mindepth 1 ! -name public-marker -print -quit)"
	[[ -z ${unexpected} ]]
	printf '%s\n' 'Action preparation and live filesystem Deploy kept private inputs outside local source.'
}

check_invalid_contract() {
	local fixture="${scratch}/mixed" entry sha log
	sha="$(git -C "${fixture}" rev-parse HEAD)"
	# Only the disposable project changes. A selected target now has a missing
	# deploy script. The named toolchain has no credentials in this fixture.
	mv -- "${fixture}/matrix/deploy-filesystem.sh" "${scratch}/held-fixture-script"
	for entry in workflow-needs-scan-evidence workflow; do
		log="${scratch}/invalid-${entry}.log"
		if dagger --progress=logs -m "${module}" call "${entry}" --repo="${fixture}" --git-sha="${sha}" \
			--event-name=push --application-image-provider=ghcr --toolchain-image-provider=github --dry-run=false >"${log}" 2>&1; then
			printf 'Invalid contract accepted: %s\n' "${entry}" >&2
			return 1
		fi
		grep -Fq 'deploy_script "matrix/deploy-filesystem.sh" must exist' "${log}"
		if grep -Eq 'Detect release targets|\[toolchain-images\]|OCI publication boundary crossed' "${log}"; then
			printf 'Planning proceeded with invalid metadata: %s\n' "${entry}" >&2
			return 1
		fi
	done
	printf '%s\n' 'Probe and workflow rejected the same missing deploy script before Detect.'
}

unset RUSH_DELIVERY_SCAN_EVIDENCE_SOCKET RUSH_DELIVERY_SCAN_EVIDENCE_DIR
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
build_consumer filesystem
run_workflow filesystem-inside "${scratch}/filesystem" "${scratch}/filesystem/runner-temp" bounded --event-name=push
check_action_isolation
build_consumer mixed
run_workflow mixed-external "${scratch}/mixed" "${scratch}/external" bounded --event-name=push
run_workflow mixed-inside "${scratch}/mixed" "${scratch}/mixed/runner-temp" legacy \
	--event-name=workflow_call --force-targets-json='["control-plane-api"]'
check_changed_selection
check_invalid_contract
printf '%s\n' 'Filesystem workflows passed without OCI evidence recovery.'
