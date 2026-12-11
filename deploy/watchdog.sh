#!/usr/bin/env bash
# Restarts the dashboard when it is running but no longer answers (a hung process: Restart=always only covers a crash).
# Run every 5 min by fridge-dashboard-watchdog.timer (see install-linux.sh). /api/health answers within about 3 s even when
# Google, Todoist or the weather are down, so only the server itself can fail this check.
# Settings: RETRY_S (wait before the second try, default 30).
set -uo pipefail

RETRY_S="${RETRY_S:-30}"
SVC=fridge-dashboard

systemctl is-active --quiet "$SVC" || exit 0   # stopped on purpose, or systemd is already restarting it
# Where the running process really listens (not re-read from .env, which could disagree with the server's own parsing and loop).
# Wildcard binds are checked on the loopback; an IPv6 address gets its brackets.
addr() {
  local pid; pid=$(systemctl show -p MainPID --value "$SVC")
  [ "${pid:-0}" != 0 ] || return 1
  ss -Hltnp | awk -v p="pid=$pid," 'index($0, p) && !n++ { print $4 }' | sed -E 's/^(0\.0\.0\.0|\*|\[::\]):/127.0.0.1:/; s/^([0-9a-fA-F:]*:[0-9a-fA-F:]*):([0-9]+)$/[\1]:\2/'
}
for try in 1 2; do
  a=$(addr) && [ -n "$a" ] && curl -fsS -m 15 -o /dev/null "http://$a/api/health" && exit 0
  [ "$try" = 1 ] && sleep "$RETRY_S"   # one miss can be a deploy or a slow start
done
systemctl is-active --quiet "$SVC" || exit 0   # stopped during the wait (a deploy): leave it
echo "no answer from /api/health twice, $RETRY_S s apart: restarting $SVC" >&2
systemctl restart "$SVC"
