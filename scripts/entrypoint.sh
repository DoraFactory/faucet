#!/bin/sh
set -eu
umask 077
export HOSTNAME=0.0.0.0
if [ "${FAUCET_MODE:-mock}" = live ]; then
  export DATABASE_PATH="${DATABASE_PATH:-/data/faucet.db}"
fi

# Railway mounts an initially root-owned volume at runtime. Only adjust its
# mount point. Application files remain read-only to the server process.
if [ "$(id -u)" = 0 ]; then
  chown node:node /data
  chmod 700 /data
  exec setpriv --reuid=node --regid=node --init-groups --no-new-privs "$@"
fi
exec "$@"
