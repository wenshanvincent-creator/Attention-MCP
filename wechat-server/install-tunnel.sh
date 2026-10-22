#!/bin/sh
set -eu
cd /opt/wechat-server
test "$#" -eq 1
printf '%s' "$1" | grep -Eq '^tunnel_[0-9a-f]{32}$'
test ! -e /etc/systemd/system/wechat-tunnel.service
if ss -ltn | grep -q ':4322 '; then
    echo 'Port 4322 is already occupied; inspect before continuing.' >&2
    exit 1
fi
install -d -m 750 -o root -g attention /etc/wechat-server
install -d -m 700 -o attention -g attention /var/lib/wechat-tunnel
sed "s/TUNNEL_ID_TO_FILL/$1/" tunnel.yaml.example > /etc/wechat-server/tunnel.yaml
chown root:attention /etc/wechat-server/tunnel.yaml
chmod 640 /etc/wechat-server/tunnel.yaml
install -d -m 755 /usr/local/libexec/attention-wechat
install -m 755 /opt/wechat-server/run-wechat-tunnel.sh /usr/local/libexec/attention-wechat/run-tunnel.sh
install -m 644 wechat-tunnel.service /etc/systemd/system/wechat-tunnel.service
systemctl daemon-reload
systemctl enable --now wechat-tunnel.service
systemctl is-active wechat-mcp wechat-tunnel attention attention-tunnel weiwei-tunnel
