#!/bin/sh
set -eu
if [ "$(id -u)" = 0 ]; then exec setpriv --reuid=redis --regid=redis --init-groups /bin/sh "$0"; fi
test "$(id -u)" = "$(id -u redis)"
umask 077
printf 'requirepass %s\nsave ""\n' "$REDISCLI_AUTH" > /tmp/rd-redis.conf
unset REDISCLI_AUTH
exec redis-server /tmp/rd-redis.conf
