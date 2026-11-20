#!/usr/bin/env bash
# Install or update the dashboard on Ubuntu Server (x86-64). Run from a checkout of this repo:
#   sudo deploy/install-linux.sh
# Safe to re-run: it updates the code, keeps server/.env, and restarts the service.
# Optional firewall (skipped unless BOTH are set; read the note below first):
#   SSH_ALLOW=192.168.1.0/24 APP_ALLOW=192.168.50.0/24 sudo -E deploy/install-linux.sh
# Other settings: NODE_VERSION (default below), APP_DIR (default /opt/fridge-dashboard).
set -euo pipefail

NODE_VERSION="${NODE_VERSION:-v24.21.0}"   # keep in step with CI; bump on purpose
APP_DIR="${APP_DIR:-/opt/fridge-dashboard}"
SVC=fridge-dashboard
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

die() { echo "ERROR: $*" >&2; exit 1; }
say() { echo "==> $*"; }

[ "$(id -u)" -eq 0 ] || die "run as root: sudo $0"
[ "$(uname -m)" = x86_64 ] || die "this script downloads the x86-64 Node build; this machine is $(uname -m)"
[ -f "$SRC/package.json" ] && [ -d "$SRC/server" ] || die "run this from a checkout of the repo ($SRC does not look like one)"
if ! grep -qi '^ID=ubuntu' /etc/os-release; then echo "WARNING: not Ubuntu; continuing, but only Ubuntu Server is tested"; fi

say "packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq curl ca-certificates rsync xz-utils ufw >/dev/null

say "Node $NODE_VERSION (official build, checksum checked)"
if [ "$(/usr/local/bin/node -v 2>/dev/null || true)" != "$NODE_VERSION" ]; then
  tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
  base="https://nodejs.org/dist/$NODE_VERSION"; tar="node-$NODE_VERSION-linux-x64.tar.xz"
  curl -fsSL "$base/$tar" -o "$tmp/$tar"
  curl -fsSL "$base/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
  (cd "$tmp" && grep " $tar\$" SHASUMS256.txt | sha256sum -c -) || die "Node download failed its checksum"
  rm -rf "/usr/local/lib/node-$NODE_VERSION"; mkdir -p "/usr/local/lib/node-$NODE_VERSION"
  tar -xJf "$tmp/$tar" -C "/usr/local/lib/node-$NODE_VERSION" --strip-components=1
  for b in node npm npx; do ln -sf "/usr/local/lib/node-$NODE_VERSION/bin/$b" "/usr/local/bin/$b"; done
fi
node -v

say "service user and code in $APP_DIR"
id fridge >/dev/null 2>&1 || useradd --system --home-dir "$APP_DIR" --shell /usr/sbin/nologin fridge
mkdir -p "$APP_DIR"
# Never copy secrets, personal backups, git history or build output from the checkout; keep the target's own .env.
rsync -a --delete --exclude /.git --exclude /node_modules --exclude /server/.env --exclude /backups --exclude /design --exclude /web/dist "$SRC/" "$APP_DIR/"
cd "$APP_DIR"
npm ci --no-audit --no-fund
npm run build
npm prune --omit=dev --no-audit --no-fund

if [ ! -f server/.env ]; then
  cp server/.env.example server/.env
  echo "Created $APP_DIR/server/.env from the example. Fill it in (secrets go here only)."
fi
chown -R fridge:fridge "$APP_DIR"
chmod 600 server/.env

say "systemd unit"
cat > "/etc/systemd/system/$SVC.service" <<UNIT
[Unit]
Description=Fridge family dashboard
After=network-online.target
Wants=network-online.target

[Service]
User=fridge
Group=fridge
WorkingDirectory=$APP_DIR
Environment=NODE_ENV=production
ExecStart=/usr/local/bin/node server/src/index.js
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable "$SVC" >/dev/null
systemctl restart "$SVC"

env_get() { grep -E "^$1=" server/.env | tail -1 | cut -d= -f2- | tr -d "\"'" || true; }
PORT="$(env_get PORT)"; PORT="${PORT:-8080}"
HOST="$(env_get HOST)"; HOST="${HOST:-127.0.0.1}"
CHECK_HOST="$HOST"; [ "$HOST" = 0.0.0.0 ] && CHECK_HOST=127.0.0.1

say "health check on http://$CHECK_HOST:$PORT/api/health"
ok=
for _ in $(seq 1 30); do
  if curl -fsS "http://$CHECK_HOST:$PORT/api/health" >/dev/null 2>&1; then ok=1; break; fi
  sleep 1
done
[ -n "$ok" ] || { journalctl -u "$SVC" -n 30 --no-pager || true; die "the service did not answer; see the log above"; }
echo "Service is up."

if [ -n "${SSH_ALLOW:-}" ] && [ -n "${APP_ALLOW:-}" ]; then
  say "firewall (SSH from $SSH_ALLOW, dashboard port $PORT from $APP_ALLOW)"
  ufw --force reset >/dev/null
  ufw default deny incoming >/dev/null
  ufw default allow outgoing >/dev/null
  ufw allow from "$SSH_ALLOW" to any port 22 proto tcp >/dev/null
  ufw allow from "$APP_ALLOW" to any port "$PORT" proto tcp >/dev/null
  ufw --force enable >/dev/null
  ufw status
else
  echo "Firewall NOT changed (set SSH_ALLOW and APP_ALLOW to enable it). Do this over a second SSH session so a mistake can't lock you out."
fi

[ "$HOST" = 127.0.0.1 ] && echo "NOTE: HOST in $APP_DIR/server/.env is 127.0.0.1, so only this machine can reach the dashboard. Set HOST to this machine's LAN address, then: sudo systemctl restart $SVC"
echo "Done. Logs: journalctl -u $SVC -f"
