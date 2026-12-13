#!/bin/sh
set -eu
if [ "$(id -u)" = 0 ]; then exec setpriv --reuid=redis --regid=redis --init-groups /bin/sh "$0"; fi
test "$(stat -c '%u:%a' /tmp/rd-redis.conf)" = "$(id -u):600"
REDISCLI_AUTH=$(sed -n 's/^requirepass //p' /tmp/rd-redis.conf)
export REDISCLI_AUTH
exec redis-cli --raw -e ping
