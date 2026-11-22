#!/usr/bin/env bash
# Nightly backup of this machine's own config and files: server/.env, server/displays.json, server/team-logos/.
# Run by the fridge-dashboard-backup systemd timer (see install-linux.sh); by hand: sudo deploy/backup.sh
# Settings: APP_DIR (default /opt/fridge-dashboard), BACKUP_DIR (default /var/backups/fridge-dashboard),
# KEEP (archives to keep, default 14). Archives hold secrets: root-only, mode 600.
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
mkdir -p "$BACKUP_DIR"

files=(server/.env)
for f in server/displays.json server/team-logos; do [ -e "$APP_DIR/$f" ] && files+=("$f"); done

out="$BACKUP_DIR/fridge-backup-$(date +%Y%m%d-%H%M%S).tar.gz"
tmp="$out.partial"; trap 'rm -f "$tmp"' EXIT   # a failed run never leaves a half archive that looks real
say "backing up ${files[*]} to $out"
tar -czf "$tmp" -C "$APP_DIR" "${files[@]}"
tar -tzf "$tmp" >/dev/null || die "the new archive does not read back"
mv "$tmp" "$out"

# Names sort by date, so everything past the newest KEEP is old. Only our own pattern is touched.
find "$BACKUP_DIR" -maxdepth 1 -name 'fridge-backup-*.tar.gz' | sort -r | tail -n +"$((KEEP + 1))" | xargs -r rm -f
# A killed run (SIGKILL, power loss) skips the trap and leaves a secret-bearing .partial behind.
find "$BACKUP_DIR" -maxdepth 1 -name 'fridge-backup-*.tar.gz.partial' -mmin +1440 -delete
say "done; $(find "$BACKUP_DIR" -maxdepth 1 -name 'fridge-backup-*.tar.gz' | wc -l) archive(s) in $BACKUP_DIR"
