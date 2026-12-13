#!/usr/bin/env bash
# Install only the qualified CLI, or reuse its exact version on PATH.
set -euo pipefail
version=v1.0.0-beta.32
[[ ${RD_VERSION:?} == "$version" ]] || { echo "This candidate requires Dagger $version." >&2; exit 1; }
if command -v dagger >/dev/null && dagger version 2>/dev/null | awk -v v="$version" '$1=="version:" && $2==v {found=1} END {exit !found}'; then
	exit 0
fi
case "$(uname -sm)" in
	'Linux x86_64') arch=amd64; checksum=ca856b5ef26d4c5e425c4cdc276d7112128022ca327d0442bd3743eec61da021 ;;
	'Linux aarch64') arch=arm64; checksum=0df8f23f40218a8b3f475a7c439af0e40dfe6cddbbb129b02e0b97e71408513d ;;
	*) echo "Preinstall the exact Dagger CLI on this runner." >&2; exit 1 ;;
esac
umask 077
bin=$(mktemp -d "${RUNNER_TEMP:?}/rd-cli.XXXXXXXX")
curl --fail --silent --show-error --location --retry 3 "https://dl.dagger.io/dagger/releases/${version#v}/dagger_${version}_linux_${arch}.tar.gz" -o "$bin/cli.tgz"
printf '%s  %s\n' "$checksum" "$bin/cli.tgz" | sha256sum --check --status
tar -xzf "$bin/cli.tgz" -C "$bin" dagger
printf '%s\n' "$bin" >>"${GITHUB_PATH:?}"
