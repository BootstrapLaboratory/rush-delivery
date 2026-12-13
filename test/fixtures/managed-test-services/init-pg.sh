#!/bin/bash
set -eu
# Fixed fixture identifiers; PostgreSQL quotes the generated password as data.
for role in control execution tracker repository; do
  case "$role" in
    control) APP_PASSWORD=$CONTROL_PW ;;
    execution) APP_PASSWORD=$EXECUTION_PW ;;
    tracker) APP_PASSWORD=$TRACKER_PW ;;
    repository) APP_PASSWORD=$REPOSITORY_PW ;;
  esac
  export APP_PASSWORD
  psql -Xq -v ON_ERROR_STOP=1 --username postgres -v role="$role" <<'SQL'
\getenv pw APP_PASSWORD
CREATE ROLE :"role" LOGIN PASSWORD :'pw';
CREATE DATABASE :"role" OWNER :"role";
REVOKE ALL ON DATABASE :"role" FROM PUBLIC;
SQL
done
unset APP_PASSWORD
psql -Xq -v ON_ERROR_STOP=1 --username postgres -c 'ALTER ROLE execution CREATEDB'
