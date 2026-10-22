#!/bin/bash
set -euo pipefail
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ca-certificates curl xz-utils
if ! command -v node >/dev/null || [[ $(node -p 'process.versions.node.split(".")[0]') != 24 ]]; then
  attention_download=$(mktemp -d)
  cd "$attention_download"
  curl -fsSLO https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt
  attention_archive=$(awk '$2 ~ /^node-v24.*-linux-x64.tar.xz$/ {print $2}' SHASUMS256.txt)
  test -n "$attention_archive"
  curl -fsSLO "https://nodejs.org/dist/latest-v24.x/$attention_archive"
  grep "  $attention_archive$" SHASUMS256.txt | sha256sum -c -
  tar -xJf "$attention_archive" -C /usr/local --strip-components=1
  ln -sf /usr/local/bin/node /usr/bin/node
fi
if ! id attention >/dev/null 2>&1; then
  useradd --system --home-dir /var/lib/attention --shell /usr/sbin/nologin attention
fi
install -d -m 0755 /opt/attention
install -d -o attention -g attention -m 0700 /var/lib/attention
install -d -m 0700 /etc/attention /etc/credstore.encrypted
if ! swapon --show=NAME --noheadings | grep -q .; then
  if [[ ! -e /swapfile ]]; then
    fallocate -l 1G /swapfile
    chmod 600 /swapfile
    mkswap /swapfile >/dev/null
  fi
  swapon /swapfile
  if ! grep -q '^/swapfile ' /etc/fstab; then
    echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
fi
tar -xzf /root/attention-app.tar.gz -C /opt/attention
sed -i 's/\r$//' /opt/attention/deploy/*.sh
cd /opt/attention
npm ci --ignore-scripts --no-audit --no-fund
install -m 0644 deploy/attention.service /etc/systemd/system/attention.service
install -m 0644 deploy/attention-tunnel.service /etc/systemd/system/attention-tunnel.service
systemctl daemon-reload
echo 'Attention runtime installed; services are not started until credentials and data arrive.'
