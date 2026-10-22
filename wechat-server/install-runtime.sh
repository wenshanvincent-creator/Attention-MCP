#!/bin/sh
set -eu
export DEBIAN_FRONTEND=noninteractive
if ! command -v docker >/dev/null 2>&1; then
    apt-get update -qq
    apt-get install -y --no-install-recommends docker.io docker-compose-v2
fi
docker compose version
systemctl enable --now docker
install -d -m 700 /opt/wechat-server
install -d -m 700 /opt/wechat-server/profile
