#!/bin/sh
set -eu
cd /opt/wechat-server
test ! -e /etc/systemd/system/wechat-mcp.service
if ss -ltn | grep -q ':4321 '; then
    echo 'Port 4321 is already occupied; inspect before continuing.' >&2
    exit 1
fi
/usr/local/bin/node --check mcp-server.mjs
install -d -m 700 mcp-state
install -m 600 qualification.json mcp-state/qualification.json
printf '%s\n' '{"round":"server-restart-verification-1"}' > mcp-state/current-round.json
chmod 600 mcp-state/current-round.json
install -m 644 wechat-mcp.service /etc/systemd/system/wechat-mcp.service
systemctl daemon-reload
systemctl enable --now wechat-mcp.service
docker update --restart unless-stopped attention-wechat-server-desktop-1
systemctl is-active wechat-mcp attention attention-tunnel weiwei-tunnel
