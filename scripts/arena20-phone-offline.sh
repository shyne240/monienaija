#!/bin/sh
# Linux/WSL2 test-only launcher: isolated loopback-only network namespace, no capabilities.
# It exposes ONLY a mode-0600 Unix socket; it never opens a public or LAN port.
set -eu
if [ "${ARENA20_PHONE_CONFIRM:-}" != 'read-only-offline-test' ]; then
  echo 'PHONE_STARTUP_FAILED: explicit offline-test confirmation required' >&2
  exit 2
fi
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
NODE=$(command -v node)
IP=$(command -v ip)
SETPRIV=$(command -v setpriv)
UNSHARE=$(command -v unshare)
PARENT_NETNS=$(readlink /proc/self/ns/net)
umask 077
exec "$UNSHARE" -U -n -c --keep-caps --kill-child=SIGTERM /bin/sh -c '
  set -eu
  "$1" link set lo up
  exec "$2" --no-new-privs --bounding-set=-all --inh-caps=-all --ambient-caps=-all \
    /usr/bin/env -i PATH=/usr/bin:/bin HOME=/tmp \
    ARENA20_PHONE_CONFIRM=read-only-offline-test ARENA20_PARENT_NETNS="$5" \
    "$3" "$4/arena20-phone-launcher.cjs"
' phone-sandbox "$IP" "$SETPRIV" "$NODE" "$HERE" "$PARENT_NETNS"
