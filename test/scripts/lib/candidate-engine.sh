#!/usr/bin/env bash
# Maintainer qualification only. No fallback to the user's default engine.
rd_require_candidate() {
	if [[ ${DAGGER_LEAVE_OLD_ENGINE-} != true || ! ${DAGGER_ENGINE-} =~ ^container\+docker://rd-beta32-[A-Za-z0-9-]+$ || -n ${_EXPERIMENTAL_DAGGER_RUNNER_HOST-} || -n ${DAGGER_SESSION_PORT-} || -n ${DAGGER_SESSION_TOKEN-} ]]; then
		printf 'Qualification requires the explicit job-owned beta.32 engine and DAGGER_LEAVE_OLD_ENGINE=true.\n' >&2
		return 1
	fi
}

# Read only the connection event. Do not echo possibly private startup logs.
rd_check_handshake() {
	awk '
		{ gsub(/\033\[[0-9;]*m/, "") }
		/ INF connected / {
			client=server=0
			for (i=1; i<=NF; i++) {
				if ($i == "client-version=v1.0.0-beta.32") client++
				if ($i == "server-version=v1.0.0-beta.32+1a5c6d85") server++
			}
			if (client!=1 || server!=1) bad=1
			found=1
		}
		END {exit !(found && !bad)}
	' "$1" || { printf 'Missing or mismatched beta.32 CLI/engine handshake.\n' >&2; return 1; }
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
	[[ ${1-} == --require-host ]] && rd_require_candidate
fi
