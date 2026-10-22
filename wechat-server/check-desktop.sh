#!/bin/sh
set -eu
cd /opt/wechat-server
docker compose ps
docker compose stats --no-stream
desktop_id=$(docker compose ps -q desktop)
test -n "$desktop_id"
docker inspect --format 'status={{.State.Status}} oom_killed={{.State.OOMKilled}} exit_code={{.State.ExitCode}} restart_count={{.RestartCount}} memory_limit={{.HostConfig.Memory}}' "$desktop_id"
docker compose exec -T desktop sh -c 'dpkg-query -W 2>/dev/null | grep -Ei "wechat|weixin"; ps -eo pid,comm | grep -Ei "wechat|weixin|selkies|Xvfb|Xorg"'
curl --silent --output /dev/null --write-out 'desktop_http_status=%{http_code}\n' http://127.0.0.1:3310/
ss -ltn | grep ':3310'
free -m
systemctl is-active attention attention-tunnel weiwei-tunnel
