#!/usr/bin/env bash
set -euo pipefail
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
source "${script_dir}/lib/candidate-engine.sh"
rd_require_candidate
root="$(cd -- "${script_dir}/../.." && pwd -P)"
mode="${1:---check}"
[[ ${mode} == --check || ${mode} == --write ]] || exit 2
module="${2:-${root}}"
scratch="$(mktemp -d)"
trap 'find "${scratch}" -depth -delete' EXIT
mkdir "${scratch}/module"
source "${script_dir}/lib/oci-local-source.sh"
# A new tracked source must enter the manifest explicitly; wildcards would
# also import private untracked files living under the same directories.
git -C "${root}" ls-files -- clients src | LC_ALL=C sort >"${scratch}/expected"
sed -nE 's@^  "((clients|src)/[^"]+)",$@\1@p' "${root}/dagger-module.toml" | LC_ALL=C sort >"${scratch}/declared"
diff -u "${scratch}/expected" "${scratch}/declared"
if [[ ${module} == "${root}" ]]; then
	oci_local_copy_module "${root}" "${scratch}/module"
else
	# Only for a caller-created bounded fixture, never copy a developer tree.
	for name in dagger-module.toml dagger.toml dagger.lock __dagger.dispatch.ts clients entrypoint package.json tsconfig.json yarn.lock src; do
		cp -R -- "${module}/${name}" "${scratch}/module/"
	done
fi
(
	cd "${scratch}/module"
	git init -q
	dagger --silent generate --require-load --auto-apply >"${scratch}/generation.stdout" 2>"${scratch}/generation.stderr" || {
		printf 'Pinned SDK generation failed in the private module copy.\n' >&2
		exit 1
	}
)
# This SDK drops the engine-native include policy when rendering the manifest.
# Preserve the maintained manifest, but fail if the generator changes anything
# else in its contract. Never patch generated dispatch or bindings.
sed '/^include = \[$/,/^\]$/d' "${root}/dagger-module.toml" | cmp - "${scratch}/module/dagger-module.toml"
cmp "${root}/dagger-module.toml" "${module}/dagger-module.toml"
for name in dagger.lock package.json tsconfig.json; do
	cmp "${module}/${name}" "${scratch}/module/${name}"
done
for name in clients entrypoint __dagger.dispatch.ts; do
	if [[ ${mode} == --write ]]; then
		cp -R -- "${scratch}/module/${name}" "${module}/"
	fi
	diff -qr -- "${module}/${name}" "${scratch}/module/${name}"
done
