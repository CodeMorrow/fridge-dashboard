#!/usr/bin/env bash
# Put a backup.sh archive back over the install, with the owners and modes install-linux.sh gives:
#   sudo systemctl stop fridge-dashboard; sudo deploy/restore.sh /var/backups/fridge-dashboard/fridge-backup-<date>.tar.gz; sudo systemctl start fridge-dashboard
# It adds and overwrites; files added since the backup (a new logo) stay.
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
# Only what backup.sh writes, as plain files and folders: anything else (../, absolute paths, code, links, devices) is refused before a byte is written.
listing=$(tar -tzf "$archive") || die "the archive does not read"
bad=$(grep -vE '^server/(\.env|displays\.json|(team-logos|data)(/[^/]+)*/?)$' <<<"$listing" || true)
bad+=$(grep -E '(^|/)\.\.?(/|$)' <<<"$listing" || true)
[ -z "$bad" ] || die "unexpected paths in the archive: $(head -3 <<<"$bad" | tr '\n' ' ')"
types=$(tar -tvzf "$archive" | cut -c1 | sort -u | tr -d '\n')
[ -z "${types//[-d]/}" ] || die "the archive holds links or special files (types: $types); a backup.sh archive has only files and folders"
grep -qx 'server/.env' <<<"$listing" || die "the archive has no server/.env"
# The running service would write its own copy of the dinners over the restored one: stop it first.
if [ "$APP_DIR" = /opt/fridge-dashboard ] && command -v systemctl >/dev/null && systemctl is-active --quiet fridge-dashboard; then
  die "stop the service first: sudo systemctl stop fridge-dashboard (start it again after the restore)"
fi

say "restoring $(wc -l <<<"$listing" | tr -d ' ') entries from $archive into $APP_DIR"
tar -xzf "$archive" -C "$APP_DIR" --no-same-owner --no-same-permissions
cd "$APP_DIR/server"
chown "$OWNER:$OWNER" .env && chmod 600 .env   # the service must read it; nobody else may
[ -f displays.json ] && chmod 644 displays.json
[ -d team-logos ] && find team-logos -type d -exec chmod 755 {} + && find team-logos -type f -exec chmod 644 {} +   # served to the frame
if [ -d data ]; then chown -R "$OWNER:$OWNER" data && chmod 700 data && find data -type f -exec chmod 600 {} +; fi
say "done; now: sudo systemctl start fridge-dashboard, then check /api/health"
