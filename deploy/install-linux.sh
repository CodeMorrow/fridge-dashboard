#!/usr/bin/env bash
# Install or update the dashboard on Ubuntu Server (x86-64). Run from a checkout of this repo:
#   sudo deploy/install-linux.sh
# Safe to re-run: it updates the code, keeps server/.env, and restarts the service.
# Optional firewall (skipped unless BOTH are set; read the note below first):
#   sudo SSH_ALLOW=192.168.1.0/24 APP_ALLOW=192.168.2.0/24 deploy/install-linux.sh
# Other settings: NODE_VERSION and NODE_SHA256 (defaults below), APP_DIR (default /opt/fridge-dashboard), BACKUP_DIR (default /var/backups/fridge-dashboard; a custom one must already exist, or set BACKUP_CREATE_DIR=1).
set -euo pipefail
unset NODE_ENV   # a NODE_ENV=production in root's shell would make npm ci skip the build tools
umask 022        # a root shell's 077 would leave Node unreadable to the build user (nobody) and the code to the service

NODE_VERSION="${NODE_VERSION:-v24.21.0}"   # keep in step with CI: .nvmrc is the source (CI checks this); bump on purpose
# sha256 of that version's node-*-linux-x64.tar.xz, from nodejs.org/dist/<version>/SHASUMS256.txt when it was pinned (CI checks it).
# Pinned here so a tampered download fails even if the same server also serves a matching checksum list. Another NODE_VERSION needs its own NODE_SHA256.
NODE_SHA256="${NODE_SHA256:-fd8e59d5a511510f6a298afb548f18c7d2b1be404d8b4a27d94fbe49f56cb2d6}"
APP_DIR="${APP_DIR:-/opt/fridge-dashboard}"
SVC=fridge-dashboard
# Nightly backups; point at the hard drive. A re-run without BACKUP_DIR keeps the value already in the unit.
BACKUP_DIR="${BACKUP_DIR:-$(sed -n 's/^Environment=BACKUP_DIR=//p' "/etc/systemd/system/$SVC-backup.service" 2>/dev/null || true)}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/fridge-dashboard}"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

die() { echo "ERROR: $*" >&2; exit 1; }
say() { echo "==> $*"; }
# The swap's exclusions: never copied in or out, and kept in $APP_DIR by --delete (team logos via the P rule).
KEEP=(--filter='P /server/team-logos/' --exclude /server/team-logos --exclude /server/data --exclude '/server/data.before-restore-*' --exclude .env --exclude /backups --exclude /tools/frame/backups --exclude /.complete)
PREV="${APP_DIR%/}.prev"
# .complete marks a whole copy: an interrupted one (Ctrl-C, ssh drop, disk full) has none and is never restored.
# It holds the path of the Node that copy ran on, so a rollback puts both back.
save_prev() { rm -f "$PREV/.complete" && rsync -a --delete "${KEEP[@]}" "$APP_DIR/" "$PREV/" && readlink -f /usr/local/bin/node > "$PREV/.complete"; }
use_node() { local b; for b in node npm npx; do ln -sfn "$1/bin/$b" "/usr/local/bin/$b"; done; }
wait_healthy() {
  local _
  for _ in $(seq 1 30); do curl -fsS "http://$CHECK_HOST:$PORT/api/health" >/dev/null 2>&1 && return 0; sleep 1; done
  return 1
}
# A new version that fails after the stop (health check included) is replaced by the copy saved in $PREV.
rollback() {
  say "the new version failed: putting the previous one back"
  systemctl stop "$SVC" 2>/dev/null || true
  local node
  node="$(cat "$PREV/.complete" 2>/dev/null)"
  [ -x "$node" ] || node="$old_node"   # a copy saved before the path was recorded
  case "$node" in /usr/local/lib/node-v*/bin/node) use_node "${node%/bin/node}";; esac
  rsync -a --delete --chown=root:root "${KEEP[@]}" "$PREV/" "$APP_DIR/" || { echo "ERROR: could not copy $PREV back; the service is stopped" >&2; return; }
  systemctl restart "$SVC" || { echo "ERROR: the previous version did not start either; the service is stopped" >&2; return; }
  if [ -z "${CHECK_HOST:-}" ]; then echo "Previous version restarted (not health-checked: the failure came before the port was read)."
  elif wait_healthy; then echo "Service is up (previous version)."
  else journalctl -u "$SVC" -n 30 --no-pager || true; echo "ERROR: the previous version did not answer either; see the log above" >&2; return; fi
  echo "ERROR: deploy FAILED and was rolled back; fix it and deploy again" >&2
}
on_exit() {
  local rc=$?
  set +e
  trap '' HUP INT TERM PIPE   # a second signal, or a closed terminal, must not cut the rollback short
  if [ "$rc" -ne 0 ] && [ -n "${swapping:-}" ]; then
    if [ -n "${have_prev:-}" ]; then rollback; else echo "ERROR: no saved version to put back; the service is stopped or broken" >&2; fi
  fi
  rm -rf "${stage:-}" "${tmp:-}"
}

[ "$(id -u)" -eq 0 ] || die "run as root: sudo $0"
case "$BACKUP_DIR" in /*) ;; *) die "BACKUP_DIR must be an absolute path";; esac
# A custom BACKUP_DIR that is missing is probably an unmounted drive; mkdir would fill the root disk instead.
if [ ! -d "$BACKUP_DIR" ] && [ "$BACKUP_DIR" != /var/backups/fridge-dashboard ] && [ "${BACKUP_CREATE_DIR:-}" != 1 ]; then
  die "$BACKUP_DIR does not exist; is the backup drive mounted? (re-run with BACKUP_CREATE_DIR=1 to create it)"
fi
# The mount point of an unmounted drive is an empty folder that exists; backups would fill the root disk.
if ! command -v findmnt >/dev/null; then
  echo "WARNING: findmnt not found; cannot check whether BACKUP_DIR is an unmounted drive's mount point"
elif findmnt --fstab -n -M "$BACKUP_DIR" >/dev/null 2>&1 && ! mountpoint -q "$BACKUP_DIR"; then   # -M: match the mount target only, not a bind mount's source
  die "$BACKUP_DIR is an fstab mount point but nothing is mounted there; mount the drive (use a subfolder of it for BACKUP_DIR)"
fi
case "$APP_DIR" in /home/*|/root/*) die "APP_DIR under /home or /root is hidden from the service (ProtectHome); use /opt";; esac
# Both go into rsync --delete and the unit files: a typo like APP_DIR=/opt would prune /opt, a space or newline would break a unit.
for d in "$APP_DIR" "$BACKUP_DIR"; do
  [[ "$d" =~ ^(/[A-Za-z0-9._-]+){2,}/?$ && "/$d/" != *"/../"* && "/$d/" != *"/./"* ]] || die "$d: use an absolute path at least two folders deep, letters, digits, . _ - only (e.g. /opt/fridge-dashboard)"
done
case "$APP_DIR" in /opt/?*|/srv/?*) ;; *) die "APP_DIR must be under /opt or /srv (e.g. /opt/fridge-dashboard): the swap prunes it with rsync --delete";; esac
# Also through symlinks (realpath -m: the folders may not exist yet), and $PREV, which save_prev prunes the same way.
real_app=$(realpath -m "$APP_DIR"); real_bak=$(realpath -m "$BACKUP_DIR")
case "$real_app" in /opt/?*|/srv/?*) ;; *) die "APP_DIR $APP_DIR is a link to $real_app; use a real folder under /opt or /srv";; esac
for a in "${APP_DIR%/}" "$PREV" "$real_app" "$(realpath -m "$PREV")"; do
  for b in "$BACKUP_DIR" "$real_bak"; do
    case "${b%/}/" in "$a"/*) die "BACKUP_DIR must not be inside ${APP_DIR%/} or $PREV (also through a link): the next install's swap would delete it";; esac
  done
done
[ "$(uname -m)" = x86_64 ] || die "this script downloads the x86-64 Node build; this machine is $(uname -m)"
[ -f "$SRC/package.json" ] && [ -d "$SRC/server" ] || die "run this from a checkout of the repo ($SRC does not look like one)"
if ! grep -qi '^ID=ubuntu' /etc/os-release; then echo "WARNING: not Ubuntu; continuing, but only Ubuntu Server is tested"; fi

say "packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq curl ca-certificates rsync xz-utils ufw >/dev/null

say "Node $NODE_VERSION (official build, checksum checked)"
# Only unpacked here: /usr/local/bin keeps pointing at the old Node until the swap, and the old one stays until the health check passes.
old_node="$(readlink -f /usr/local/bin/node 2>/dev/null || true)"
node_dir="/usr/local/lib/node-$NODE_VERSION"
if [ "$("$node_dir/bin/node" -v 2>/dev/null || true)" != "$NODE_VERSION" ]; then
  tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
  base="https://nodejs.org/dist/$NODE_VERSION"; tar="node-$NODE_VERSION-linux-x64.tar.xz"
  curl -fsSL "$base/$tar" -o "$tmp/$tar"
  echo "$NODE_SHA256  $tmp/$tar" | sha256sum -c - >/dev/null || die "Node download does not match NODE_SHA256 (set NODE_SHA256 too when you change NODE_VERSION)"
  # Unpacked beside the final name, so a half-unpacked Node is never mistaken for a whole one.
  rm -rf "$node_dir.part"; mkdir -p "$node_dir.part"
  tar -xJf "$tmp/$tar" -C "$node_dir.part" --strip-components=1
  rm -rf "$node_dir"; mv "$node_dir.part" "$node_dir"
fi
"$node_dir/bin/node" -v

say "service user and code in $APP_DIR"
id fridge >/dev/null 2>&1 || useradd --system --home-dir "$APP_DIR" --shell /usr/sbin/nologin fridge
mkdir -p "$APP_DIR"
# Build in a scratch copy while the old version keeps serving: a failed install or build leaves it running untouched.
# Never copy secrets, dumps, backups, git history or build output from the checkout.
stage="$(mktemp -d)"; trap on_exit EXIT
# Without these a dropped ssh or a kill can reach on_exit with status 0, which skips the rollback.
trap 'exit 129' HUP; trap 'exit 130' INT; trap 'exit 143' TERM; trap 'exit 141' PIPE
# Common stray files in the checkout (.env.bak, a downloaded backup, a key) would land in world-readable /opt: skipped too (not a full list).
rsync -a --include /server/.env.example --exclude '.env.*' --exclude '*.tar.gz' --exclude '*.tgz' --exclude '*.zip' --exclude '*.bak' --exclude '*.pem' --exclude '*.key' \
  --exclude /server/data --exclude /server/team-logos \
  --exclude /.git --exclude /node_modules --exclude .env --exclude /backups --exclude /design --exclude /web/dist \
  --exclude /tools/frame/backups --exclude '*.dump' --exclude '*.img' --exclude '*.bin' "$SRC/" "$stage/"
# --ignore-scripts: no package's install script runs as root (esbuild's only checks its binary, which comes from @esbuild/linux-x64).
# The build runs as nobody, so no dependency's code (vite, esbuild, a plugin) ever runs as root; its HOME and npm cache live in the stage.
chown -R nobody:nogroup "$stage"
# shellcheck disable=SC2016 # $1 is expanded by the inner sh, on purpose
runuser -u nobody -- env PATH="$node_dir/bin:$PATH" HOME="$stage/.npm-home" npm_config_cache="$stage/.npm-home/cache" sh -c \
  'cd "$1" && npm ci --ignore-scripts --no-audit --no-fund && npm run build && npm prune --omit=dev --ignore-scripts --no-audit --no-fund' sh "$stage"
rm -rf "$stage/.npm-home"; chown -R root:root "$stage"   # back to root before anything else reads it
chmod -R u=rwX,go=rX "$stage"   # a checkout made under umask 077 would leave /opt unreadable to the service
# $PREV holds the last version that passed the health check (code only: KEEP leaves out .env, dinners and logos), refreshed
# below after a good deploy, so a re-run after a failed rollback can't overwrite it with a broken tree. None yet: save the running one.
if [ ! -f "$PREV/.complete" ] && [ -f "$APP_DIR/package.json" ]; then
  say "saving the running version to $PREV"
  save_prev
fi
[ -f "$PREV/.complete" ] && have_prev=1
# Stop only to swap, so the live service never runs on a half-replaced tree; a failure from here to the health check puts $PREV back.
swapping=1
systemctl stop "$SVC" 2>/dev/null || true
use_node "$node_dir"
# Keep the target's own .env, dinners (server/data) and team logos (git-ignored, the owner's own files): excluded and protected
# from --delete. Code ends up root-owned.
rsync -a --delete --chown=root:root "${KEEP[@]}" "$stage/" "$APP_DIR/"
cd "$APP_DIR"

if [ ! -f server/.env ]; then
  install -m 600 -o fridge -g fridge server/.env.example server/.env
  echo "Created $APP_DIR/server/.env from the example. Fill it in (secrets go here only)."
fi
chown fridge:fridge server/.env   # the only thing the service owns; the code is read-only to it
chmod 600 server/.env
[ -d server/team-logos ] && chown -R root:root server/team-logos
# The one folder the service may write: the dinners the family enters on the dashboard. Kept across re-runs (P rule above), backed up nightly.
install -d -m 700 -o fridge -g fridge server/data
chown -R fridge:fridge server/data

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
# A start that keeps failing (HOST not assigned yet, bad displays.json) waits longer each time, up to 5 min, instead of a line every 5 s.
RestartSteps=6
RestartMaxDelaySec=300
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=$APP_DIR/server/data
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectKernelLogs=true
ProtectControlGroups=true
ProtectClock=true
ProtectHostname=true
RestrictNamespaces=true
RestrictRealtime=true
RestrictSUIDSGID=true
LockPersonality=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
CapabilityBoundingSet=
SystemCallArchitectures=native
SystemCallFilter=@system-service
SystemCallFilter=~@privileged @resources
# A blocked call fails with EPERM instead of killing the service; systemd logs nothing, the app may or may not.
SystemCallErrorNumber=EPERM
UMask=0077
# Not set on purpose: MemoryDenyWriteExecute (Node's JIT needs it off); AF_NETLINK (DNS lookups may use it, but fell back fine in a live test).

[Install]
WantedBy=multi-user.target
UNIT

# Nightly backup at 03:30 (after the frame's 3 AM reload). Persistent: a run missed while powered off happens at next boot.
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR" || echo "WARNING: could not chmod $BACKUP_DIR (vfat/exfat drive?); who can read the archives is set by the drive's mount options"
cat > "/etc/systemd/system/$SVC-backup.service" <<UNIT
[Unit]
Description=Fridge dashboard nightly backup
RequiresMountsFor=$BACKUP_DIR

[Service]
Type=oneshot
Environment=APP_DIR=$APP_DIR
Environment=BACKUP_DIR=$BACKUP_DIR
ExecStart=$APP_DIR/deploy/backup.sh
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
# server/data: the last-backup stamp the frame's "The nightly backup didn't run" note reads.
ReadWritePaths=$BACKUP_DIR $APP_DIR/server/data
UNIT
cat > "/etc/systemd/system/$SVC-backup.timer" <<UNIT
[Unit]
Description=Fridge dashboard nightly backup

[Timer]
OnCalendar=*-*-* 03:30:00
Persistent=true

[Install]
WantedBy=timers.target
UNIT
# Hang watchdog: a crash restarts the service on its own, a hung one does not (deploy/watchdog.sh). Every 5 min, from 2 min after boot.
cat > "/etc/systemd/system/$SVC-watchdog.service" <<UNIT
[Unit]
Description=Fridge dashboard hang watchdog

[Service]
Type=oneshot
ExecStart=$APP_DIR/deploy/watchdog.sh
UNIT
cat > "/etc/systemd/system/$SVC-watchdog.timer" <<UNIT
[Unit]
Description=Fridge dashboard hang watchdog

[Timer]
OnBootSec=2min
OnActiveSec=2min
OnUnitActiveSec=5min

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now "$SVC-backup.timer" >/dev/null
systemctl enable --now "$SVC-watchdog.timer" >/dev/null
systemctl enable "$SVC" >/dev/null
systemctl restart "$SVC"

# Read as the server reads it (server/src/config.js): spaces around the name and "=" allowed, the first line of a name wins.
env_get() { sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*//p" server/.env 2>/dev/null | head -n 1 | tr -d "\"'\r" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//' || true; }
PORT="$(env_get PORT)"; PORT="${PORT:-8080}"
[ "$PORT" -ge 1024 ] 2>/dev/null || die "PORT must be a number of 1024 or more (the service is not allowed to bind lower ports); fix server/.env"
HOST="$(env_get HOST)"; HOST="${HOST:-127.0.0.1}"
CHECK_HOST="$HOST"; [ "$HOST" = 0.0.0.0 ] && CHECK_HOST=127.0.0.1

say "health check on http://$CHECK_HOST:$PORT/api/health"
wait_healthy || { journalctl -u "$SVC" -n 30 --no-pager || true; die "the service did not answer; see the log above"; }
swapping=
echo "Service is up."
say "saving this version to $PREV (put back if a later deploy fails)"
save_prev || echo "WARNING: could not save this version to $PREV (a later rollback uses an older copy, or the next deploy saves the running version first)"
find /usr/local/lib -maxdepth 1 -name 'node-v*' ! -name "node-$NODE_VERSION" -exec rm -rf {} + || echo "WARNING: could not delete old Node versions in /usr/local/lib"

if [ -n "${SSH_ALLOW:-}" ] && [ -n "${APP_ALLOW:-}" ]; then
  SSHP="$(sshd -T 2>/dev/null | awk '$1=="port"{print $2; exit}')"; SSHP="${SSHP:-22}"
  # Lockout guard: every ssh session connected right now must come from inside SSH_ALLOW (set FORCE_FW=1 to skip).
  in_net() { python3 -c 'import ipaddress,sys; sys.exit(0 if ipaddress.ip_address(sys.argv[1]) in ipaddress.ip_network(sys.argv[2], False) else 1)' "$1" "$2"; }
  if [ "${FORCE_FW:-}" != 1 ]; then
    for peer in $(ss -Htn state established "( sport = :$SSHP )" | awk '{print $4}'); do
      ip="${peer%:*}"; ip="${ip#[}"; ip="${ip%]}"; ip="${ip#::ffff:}"
      in_net "$ip" "$SSH_ALLOW" || die "ssh session from $ip is outside SSH_ALLOW=$SSH_ALLOW; the firewall would lock you out. Fix SSH_ALLOW, or FORCE_FW=1 to override."
    done
  fi
  say "firewall (SSH port $SSHP from $SSH_ALLOW, dashboard port $PORT from $APP_ALLOW)"
  # Rules are added before enabling, and existing rules are kept (re-running adds no duplicates).
  ufw default deny incoming >/dev/null
  ufw default allow outgoing >/dev/null
  ufw allow from "$SSH_ALLOW" to any port "$SSHP" proto tcp >/dev/null
  ufw allow from "$APP_ALLOW" to any port "$PORT" proto tcp >/dev/null
  ufw --force enable >/dev/null
  ufw status
else
  echo "Firewall NOT changed (set SSH_ALLOW and APP_ALLOW to enable it). Do this over a second SSH session so a mistake can't lock you out."
fi

[ "$HOST" = 127.0.0.1 ] && echo "NOTE: HOST in $APP_DIR/server/.env is 127.0.0.1, so only this machine can reach the dashboard. Set HOST to this machine's LAN address, then: sudo systemctl restart $SVC"
echo "Done. Logs: journalctl -u $SVC -f"
