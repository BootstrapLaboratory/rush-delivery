#!/bin/sh
# Used only as /grype in a disposable module. Exercise the real CLI/file API.
set -eu
test "$1" = oci-archive:/input/image.tar
test -s /input/image.tar
shift
while [ "$#" -gt 0 ]; do
	case "$1" in
	--quiet) shift ;;
	--output)
		test "$2" = json
		shift 2
		;;
	--file)
		output=$2
		shift 2
		;;
	--config)
		test -f "$2"
		shift 2
		;;
	*) exit 42 ;;
	esac
done
echo SCAN_FIXTURE_EVALUATED >&2
mode=$(cat /fixture-mode)
[ "${mode}" != missing ] || exit 1
cp /fixture-report "${output}"
case "${mode}" in
partial) exit 1 ;;
threshold) exit 2 ;;
*) exit 0 ;;
esac
