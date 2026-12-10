#!/bin/sh
# Runs only in the pinned Skopeo container. /scratch is a bounded tmpfs.
set -eu
export TMPDIR=/scratch
ulimit -f 524288
skopeo copy --all --preserve-digests --src-tls-verify=true \
	--src-authfile /run/registry-auth.json "docker://$1" \
	oci-archive:/scratch/image.tar
archive_size="$(wc -c </scratch/image.tar)"
test "${archive_size}" -le 268435456
cp /scratch/image.tar /tmp/published-image.tar
