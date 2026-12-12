#!/usr/bin/env bash
# Only tracked module inputs plus the two explicit new source files while
# package-only work is uncommitted. Do not copy arbitrary untracked files.
oci_local_copy_module() {
	local root="$1" module="$2" source
	# All callers enable pipefail, so a failed producer fails the import.
	# shellcheck disable=SC2312
	git -C "${root}" ls-files -z -- dagger-module.toml dagger.toml dagger.lock __dagger.dispatch.ts clients entrypoint package.json tsconfig.json tsconfig.dispatch.json yarn.lock src |
		tar -C "${root}" --null -T - -cf - | tar -C "${module}" -xf -
	for source in src/stages/package-stage/package-only-{controls,selection}.ts; do
		if [[ -f ${root}/${source} && ! -e ${module}/${source} ]]; then
			mkdir -p -- "${module}/src/stages/package-stage"
			cp -- "${root}/${source}" "${module}/${source}"
		fi
	done
}
