#!/bin/bash
set -euo pipefail
CONTROL_PLANE_API_KEY=$(cat "$CREDENTIALS_DIRECTORY/control-plane-api-key")
export CONTROL_PLANE_API_KEY
exec /usr/local/bin/tunnel-client run --profile-file /etc/attention/tunnel.yaml
