#!/usr/bin/env bash
# Sets up a Trexys node on a fresh Ubuntu 22.04/24.04 server that runs nothing else.
# Run as root:  DOMAIN=api.example.com bash deploy/install.sh
# Strangers' code will run on this machine (inside locked-down containers). Do not use a server that hosts other sites.
set -euo pipefail
: "${DOMAIN:?set DOMAIN to the hostname that points at this server, e.g. DOMAIN=api.example.com}"
REPO_DIR=/opt/trexys
export DEBIAN_FRONTEND=noninteractive

apt-get update -y
apt-get install -y ca-certificates curl gnupg git debian-keyring debian-archive-keyring apt-transport-https ufw

# Docker (official repo)
if ! command -v docker >/dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" > /etc/apt/sources.list.d/docker.list
  apt-get update -y && apt-get install -y docker-ce docker-ce-cli containerd.io
fi

# Node.js 22 (NodeSource)
if ! node -v 2>/dev/null | grep -q '^v2[2-9]'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

# Caddy for HTTPS
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi

# Service user: may talk to Docker, nothing else
id trexys >/dev/null 2>&1 || useradd --system --home /var/lib/trexys --create-home --shell /usr/sbin/nologin trexys
usermod -aG docker trexys

# deploy/push.sh copies the code here; otherwise clone it
if [ ! -f "$REPO_DIR/server/main.js" ]; then git clone https://github.com/trexys-labs/trexys.git "$REPO_DIR"; fi
[ -d "$REPO_DIR/.git" ] && git -C "$REPO_DIR" pull --ff-only || true
# the landing site is optional (not part of the public repo)
SITE=0; [ -f "$REPO_DIR/site/server.mjs" ] && SITE=1
if [ $SITE = 1 ]; then
  (cd "$REPO_DIR/site" && npm ci --omit=dev --no-audit --no-fund)
  install -d -o trexys -g trexys -m 0700 "$REPO_DIR/site/data"
  chown -R trexys:trexys "$REPO_DIR/site/data"
fi

for img in alpine:3.20 python:3.12-slim node:22-slim; do docker pull -q "$img"; done

install -m 0644 "$REPO_DIR/deploy/trexys.service" /etc/systemd/system/trexys.service
CADDY=Caddyfile.node
if [ $SITE = 1 ]; then install -m 0644 "$REPO_DIR/deploy/trexys-site.service" /etc/systemd/system/trexys-site.service; CADDY=Caddyfile; fi
sed "s/{DOMAIN}/$DOMAIN/g" "$REPO_DIR/deploy/$CADDY" > /etc/caddy/Caddyfile

ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw --force enable

systemctl daemon-reload
systemctl enable --now trexys
systemctl restart trexys
if [ $SITE = 1 ]; then systemctl enable --now trexys-site; systemctl restart trexys-site; fi
systemctl reload caddy || systemctl restart caddy

sleep 2
curl -fsS http://127.0.0.1:8787/v1/node && echo
[ $SITE = 1 ] && curl -fsS -o /dev/null -w "site: %{http_code}\n" http://127.0.0.1:5820/
echo "Done. Public API: https://$DOMAIN  (logs: journalctl -u trexys -f)"
echo "Fund an account: sudo -u trexys TREXYS_DATA=/var/lib/trexys node $REPO_DIR/server/main.js credit <account> <USDC>"
