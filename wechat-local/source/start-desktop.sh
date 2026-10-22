#!/bin/sh
set -eu
cd /opt/wechat-server
if [ ! -s .env ]; then
    umask 077
    python3 - <<'PY'
import secrets
from pathlib import Path
p = Path('.env')
with p.open('x') as file:
    file.write('WECHAT_DESKTOP_PASSWORD='+secrets.token_urlsafe(24)+'\n')
p.chmod(0o600)
PY
fi
docker compose config --quiet
docker compose pull desktop
docker compose up -d desktop
docker compose ps
