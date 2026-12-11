#!/usr/bin/env bash
# Restarts the dashboard when it is running but no longer answers (a hung process: Restart=always only covers a crash).
# Run every 5 min by fridge-dashboard-watchdog.timer (see install-linux.sh). /api/health answers within about 3 s even when
# Google, Todoist or the weather are down, so only the server itself can fail this check.
# Settings: APP_DIR (default /opt/fridge-dashboard), RETRY_S (wait before the second try, default 30).
set -uo pipefail

APP_DIR="${APP_DIR:-/opt/fridge-dashboard}"
RETRY_S="${RETRY_S:-30}"
SVC=fridge-dashboard

env_get() { grep -E "^$1=" "$APP_DIR/server/.env" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d "\"'\r" || true; }
PORT="$(env_get PORT)"; PORT="${PORT:-8080}"
HOST="$(env_get HOST)"; HOST="${HOST:-127.0.0.1}"; [ "$HOST" = 0.0.0.0 ] && HOST=127.0.0.1

systemctl is-active --quiet "$SVC" || exit 0   # stopped on purpose, or systemd is already restarting it
for try in 1 2; do
  curl -fsS -m 15 -o /dev/null "http://$HOST:$PORT/api/health" && exit 0
  [ "$try" = 1 ] && sleep "$RETRY_S"   # one miss can be a deploy or a slow start
done
systemctl is-active --quiet "$SVC" || exit 0   # stopped during the wait (a deploy): leave it
echo "no answer from /api/health twice, $RETRY_S s apart: restarting $SVC" >&2
systemctl restart "$SVC"
