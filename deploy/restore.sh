#!/usr/bin/env bash
# Put a backup.sh archive back over the install, with the owners and modes install-linux.sh gives:
#   sudo systemctl stop fridge-dashboard; sudo deploy/restore.sh /var/backups/fridge-dashboard/fridge-backup-<date>.tar.gz; sudo systemctl start fridge-dashboard
# It adds and overwrites; files added since the backup (a new logo) stay. The data from before is kept in server/data.before-restore-*.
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
APP_DIR=$(cd "$APP_DIR" && pwd)   # the copies below run from the temp folder
[ ! -L "$APP_DIR/server/data" ] || die "$APP_DIR/server/data is a link; the installer makes it a folder"
# Only what backup.sh writes, as plain files and folders: anything else (../, absolute paths, code, links, devices) is refused before a byte is written.
listing=$(tar -tzf "$archive") || die "the archive does not read"
bad=$(grep -vE '^server/(\.env|displays\.json|(team-logos|data)(/[^/]+)*/?)$' <<<"$listing" || true)
bad+=$(grep -E '(^|/)\.\.?(/|$)' <<<"$listing" || true)
[ -z "$bad" ] || die "unexpected paths in the archive: $(head -3 <<<"$bad" | tr '\n' ' ')"
types=$(tar -tvzf "$archive" | cut -c1 | sort -u | tr -d '\n')
[ -z "${types//[-d]/}" ] || die "the archive holds links or special files (types: $types); a backup.sh archive has only files and folders"
grep -qx 'server/.env' <<<"$listing" || die "the archive has no server/.env"
# The running service would write its own copy of the dinners over the restored one: stop it first.
# Guarded: the folder the service runs from, wherever it was installed. A restore into any other folder (the drill) is fine.
if command -v systemctl >/dev/null && systemctl is-active --quiet fridge-dashboard; then
  dir=$(systemctl show -p WorkingDirectory --value fridge-dashboard) || dir=''
  if [ -z "$dir" ] || [ "$APP_DIR" -ef "$dir" ]; then   # can't tell where it runs from: refuse
    die "stop the service first: sudo systemctl stop fridge-dashboard (start it again after the restore)"
  fi
fi

say "restoring $(wc -l <<<"$listing" | tr -d ' ') entries from $archive into $APP_DIR"
# Extract into a fresh root-owned folder, never over server/data (the service user can write it): tar, chown and chmod would follow links planted there.
tmp=$(mktemp -d "$APP_DIR/server/.restore.XXXXXX")
# The live data/ waits beside $tmp, never in it, while the restored copy takes its place: a stop between the two renames
# (an error, Ctrl-C, a dropped ssh) puts it back instead of deleting it with $tmp. After the swap it is kept, not deleted, so
# restoring the wrong (older) archive loses nothing: the dinners entered since are still in data.before-restore-*.
# A kill -9 or power cut between the renames leaves server/data missing and the old copy in data.before-restore-*: move it back.
old="$APP_DIR/server/data.before-restore-$(date +%Y%m%d-%H%M%S)-$$"
cleanup() {
  rm -rf "$tmp"
  [ -d "$old" ] || return 0
  if [ -e "$APP_DIR/server/data" ]; then return 0   # the swap was done: the old copy is the one we keep
  elif mv "$old" "$APP_DIR/server/data"; then echo "ERROR: stopped part way; server/data is as it was before the restore, but whatever the archive held of .env, displays.json and team-logos is already in place" >&2
  else echo "ERROR: stopped part way; the data from before the restore is in $old: move it to $APP_DIR/server/data (whatever the archive held of .env, displays.json and team-logos is already in place)" >&2; fi
}
trap cleanup EXIT
tar -xzf "$archive" -C "$tmp" --no-same-owner --no-same-permissions
cd "$tmp/server"
chown "$OWNER:$OWNER" .env && chmod 600 .env   # the service must read it; nobody else may
[ -f displays.json ] && chmod 644 displays.json
[ -d team-logos ] && find team-logos -type d -exec chmod 755 {} + && find team-logos -type f -exec chmod 644 {} +   # served to the frame
# data/ is the one folder the service user can write: build the merged copy here (current files, then the backup's over them),
# then swap it in by renames in server/ (root-only), which never follow links. Links in the current data/ are copied as links (-P) and dropped.
if [ -d data ]; then
  mkdir merged
  [ ! -d "$APP_DIR/server/data" ] || cp -RPp "$APP_DIR/server/data/." merged/
  find merged ! -type d ! -type f -delete   # links, and FIFOs (copying a file onto one would hang)
  cp -Rp data/. merged/
  chown -R "$OWNER:$OWNER" merged && chmod 700 merged && find merged -type f -exec chmod 600 {} +
fi
# server/ itself is root-owned, so these three can't hold planted links; the copy just overwrites.
for n in .env displays.json team-logos; do [ ! -e "$n" ] || cp -Rp "$n" "$APP_DIR/server/"; done
if [ -d merged ]; then
  [ ! -e "$APP_DIR/server/data" ] && [ ! -L "$APP_DIR/server/data" ] || mv "$APP_DIR/server/data" "$old"
  mv merged "$APP_DIR/server/data"   # data/ is gone by now, so this is a plain rename
  [ ! -d "$old" ] || say "the data from before the restore is kept in $old (delete it once the restore looks right)"
fi
say "done; now: sudo systemctl start fridge-dashboard, then check /api/health"
