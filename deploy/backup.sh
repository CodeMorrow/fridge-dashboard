#!/usr/bin/env bash
# Nightly backup of this machine's own config and files: server/.env, server/displays.json, server/team-logos/, server/data/ (dinners).
# Run by the fridge-dashboard-backup systemd timer (see install-linux.sh); by hand: sudo deploy/backup.sh
# Settings: APP_DIR (default /opt/fridge-dashboard), BACKUP_DIR (default /var/backups/fridge-dashboard),
# KEEP (archives to keep, default 14), BACKUP_CREATE_DIR=1 (create BACKUP_DIR if missing; off by default so an
# unmounted external drive fails loudly instead of filling the root disk). Archives hold secrets: root-only, mode 600.
set -euo pipefail
umask 077

APP_DIR="${APP_DIR:-/opt/fridge-dashboard}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/fridge-dashboard}"
KEEP="${KEEP:-14}"

die() { echo "ERROR: $*" >&2; exit 1; }
say() { echo "==> $*"; }

[ -f "$APP_DIR/server/.env" ] || die "$APP_DIR/server/.env not found; is APP_DIR right?"
[ "$KEEP" -ge 1 ] 2>/dev/null || die "KEEP must be a number of 1 or more"
KEEP=$((10#$KEEP))   # "08" is not octal
if [ ! -d "$BACKUP_DIR" ]; then
  [ "${BACKUP_CREATE_DIR:-}" = 1 ] || die "$BACKUP_DIR does not exist; is the backup drive mounted? (set BACKUP_CREATE_DIR=1 to create it)"
  mkdir -p "$BACKUP_DIR"
fi

files=(server/.env)
for f in server/displays.json server/team-logos server/data; do [ -e "$APP_DIR/$f" ] && files+=("$f"); done

# A killed run (SIGKILL, power loss) skips the trap and leaves a secret-bearing .partial behind. Swept first so a failing tar cannot keep them.
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'fridge-backup-*.tar.gz.partial' -mmin +1440 -delete || say "WARNING: could not sweep old .partial files" >&2

out="$BACKUP_DIR/fridge-backup-$(date +%Y%m%d-%H%M%S).tar.gz"
tmp="$out.partial"; trap 'rm -f "$tmp"' EXIT   # a failed run never leaves a half archive that looks real
say "backing up ${files[*]} to $out"
tar -czf "$tmp" -C "$APP_DIR" "${files[@]}"
listing=$(tar -tvzf "$tmp") || die "the new archive does not read back"
# restore.sh refuses a whole archive over one link or special file: fail now, while the older good ones are still here.
bad=$(grep -v '^[-d]' <<<"$listing" | head -n 3 || true)
[ -z "$bad" ] || die "links or special files cannot be restored; remove them and run again: $bad"
mv "$tmp" "$out"

# Names sort by date, so everything past the newest KEEP is old. Only our own pattern is touched.
prune_failed=0
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'fridge-backup-*.tar.gz' | sort -r | tail -n +"$((KEEP + 1))" | xargs -r rm -f || prune_failed=1
# The new archive is safe by now; failing here makes the unit show as failed instead of the disk slowly filling unseen.
[ "$prune_failed" = 0 ] || die "could not prune old archives (the new backup was written)"
# The service user can write data/: remove the old stamp, then create a new one with noclobber (O_EXCL), which fails on a link planted in between.
# The server shows "The nightly backup didn't run" on the frame when this stamp is over 26 h old (see attention() in server/src/index.js).
[ ! -d "$APP_DIR/server/data" ] || { rm -f "$APP_DIR/server/data/last-backup" && (set -C; : > "$APP_DIR/server/data/last-backup"); } || die "could not stamp $APP_DIR/server/data/last-backup (the new backup was written)"
say "done; $(find "$BACKUP_DIR" -maxdepth 1 -name 'fridge-backup-*.tar.gz' | wc -l) archive(s) in $BACKUP_DIR"
