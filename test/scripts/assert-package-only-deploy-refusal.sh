#!/usr/bin/env bash
set -euo pipefail

[[ $# == 5 && ($4 == control-plane-api || $4 == matrix-worker) ]] || exit 2
module="$1" bundle="$2" sha="$3" target="$4" log="$5"
manifest="${bundle}/.dagger/runtime/package-manifest.json"
[[ -s ${manifest} ]] || exit 1
status=0
NO_COLOR=1 DAGGER_NO_NAG=1 timeout --kill-after=10s 300s \
	dagger --progress=plain -m "${module}" call deploy-release --repo="${bundle}" \
	--git-sha="${sha}" --package-manifest-file="${manifest}" --environment=acceptance \
	--release-targets-json="[\"${target}\"]" --dry-run=false >"${log}" 2>&1 || status=$?
if ((status != 1)) || ! grep -Fq "Unknown release target \"${target}\" in services mesh." "${log}" ||
	grep -Eq '\[deploy-release\] (wave |selected targets:|.*deploy tag)|accepted immutable image:' "${log}"; then
	printf 'Expected mesh membership refusal before Deploy scripts or tag updates.\n' >&2
	exit 1
fi
