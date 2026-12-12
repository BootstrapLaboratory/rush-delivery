#!/usr/bin/env bash
# Fresh hosted Linux runners only. The caller selects the endpoint even before
# the CLI installer (it may invoke "dagger version"). Runner teardown owns it.
set -euo pipefail
dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
source "${dir}/lib/candidate-engine.sh"
rd_require_candidate
name="${DAGGER_ENGINE#container+docker://}"
image=registry.dagger.io/engine@sha256:69a81f87f91fcf185f04500a6b3509dd00a5a6d0728c85032ee3edcfd9c380a0
cd "${RUNNER_TEMP:?}"
existing_container="$(docker ps -aq --filter "name=^/${name}$")"
existing_volume="$(docker volume ls -q --filter "name=^${name}-state$")"
[[ -z ${existing_container} && -z ${existing_volume} ]] || { printf 'Candidate resource name already in use.\n' >&2; exit 1; }
server="$(DAGGER_ENGINE="image+docker://${image}?container=${name}&volume=${name}-state&cleanup=false" dagger -M --silent -c version)"
[[ ${server} == v1.0.0-beta.32+1a5c6d85 ]]
[[ $(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/dagger"}}{{.Name}}{{end}}{{end}}' "${name}") == "${name}-state" ]]
