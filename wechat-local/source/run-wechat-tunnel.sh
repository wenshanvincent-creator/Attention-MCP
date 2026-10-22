#!/bin/sh
set -eu
: "${CREDENTIALS_DIRECTORY:?systemd credential directory is required}"
CONTROL_PLANE_API_KEY=$(cat "$CREDENTIALS_DIRECTORY/control-plane-api-key")
export CONTROL_PLANE_API_KEY
if [ "$#" -eq 0 ]; then
    set -- run
fi
exec /usr/local/bin/tunnel-client "$@" --profile-file /etc/wechat-server/tunnel.yaml
