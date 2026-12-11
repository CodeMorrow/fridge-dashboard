#!/usr/bin/env bash
# Put a backup.sh archive back over the install, with the owners and modes install-linux.sh gives:
#   sudo deploy/restore.sh /var/backups/fridge-dashboard/fridge-backup-<date>.tar.gz && sudo systemctl restart fridge-dashboard
# Settings: APP_DIR (default /opt/fridge-dashboard), OWNER (the service user, default fridge).
# Drill without touching the live install: sudo APP_DIR=$(mktemp -d) deploy/restore.sh <archive> (see deploy/CHECKLIST.md).
set -euo pipefail
umask 077

APP_DIR="${APP_DIR:-/opt/fridge-dashboard}"
OWNER="${OWNER:-fridge}"
archive="${1:-}"

die() { echo "ERROR: $*" >&2; exit 1; }
say() { echo "==> $*"; }

[ -f "$archive" ] || die "usage: restore.sh <fridge-backup-*.tar.gz>"
[ -d "$APP_DIR/server" ] || die "$APP_DIR/server not found; install first (deploy/install-linux.sh) or set APP_DIR"
# Only what backup.sh writes: an archive with anything else (../, absolute paths, code) is refused before a byte is written.
listing=$(tar -tzf "$archive") || die "the archive does not read"
bad=$(grep -vE '^server/(\.env|displays\.json|team-logos(/[A-Za-z0-9_.-]*)?|data(/[A-Za-z0-9_.-]*)?)$' <<<"$listing" || true)
[ -z "$bad" ] || die "unexpected paths in the archive: $(head -3 <<<"$bad" | tr '\n' ' ')"
grep -qx 'server/.env' <<<"$listing" || die "the archive has no server/.env"

say "restoring $(wc -l <<<"$listing" | tr -d ' ') entries from $archive into $APP_DIR"
tar -xzf "$archive" -C "$APP_DIR" --no-same-owner --no-same-permissions
cd "$APP_DIR/server"
chown "$OWNER:$OWNER" .env && chmod 600 .env   # the service must read it; nobody else may
[ -f displays.json ] && chmod 644 displays.json
[ -d team-logos ] && chmod 755 team-logos && find team-logos -type f -exec chmod 644 {} +   # served to the frame
if [ -d data ]; then chown -R "$OWNER:$OWNER" data && chmod 700 data && find data -type f -exec chmod 600 {} +; fi
say "done; now: sudo systemctl restart fridge-dashboard, then check /api/health"
