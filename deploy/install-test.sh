#!/usr/bin/env bash
# CI only: runs the installer for real (good deploy, failed build, failed start) on a throwaway Ubuntu machine.
set -euo pipefail
if [ "${CI:-}" != true ] || [ "$(id -u)" -ne 0 ]; then echo "refusing: this installs over /opt; CI runs it as root" >&2; exit 1; fi
APP=/opt/fridge-dashboard
SVC=fridge-dashboard
src="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d)"
done_ok=
trap '[ -n "$done_ok" ] || journalctl -u $SVC -n 50 --no-pager; rm -rf "$work"' EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }
healthy() { curl -fsS http://127.0.0.1:8080/api/health >/dev/null || fail "not healthy ($1)"; }
kept() {
  grep -qx '# kept' $APP/server/.env || fail ".env was replaced ($1)"
  for f in data/keep team-logos/keep.png data.before-restore-1/keep; do [ -f "$APP/server/$f" ] || fail "server/$f is gone ($1)"; done
}

echo "--- first install, from a checkout made under umask 077"
cp -a "$src" "$work/good"; chmod -R go= "$work/good"
"$work/good/deploy/install-linux.sh"
healthy "first install"
hidden="$(find $APP ! -type l ! -perm -o=r ! -path "$APP/server/.env" ! -path "$APP/server/data*")"
[ -z "$hidden" ] || fail "not readable by the service: $hidden"

echo "--- redeploy keeps the machine's own files and drops stale code"
echo '# kept' >> $APP/server/.env
mkdir -p $APP/server/team-logos $APP/server/data.before-restore-1
touch $APP/server/data/keep $APP/server/team-logos/keep.png $APP/server/data.before-restore-1/keep $APP/server/stale.js
"$work/good/deploy/install-linux.sh"
healthy redeploy; kept redeploy
[ "$(stat -c %a $APP/server/.env)" = 600 ] || fail ".env is not mode 600"
[ ! -e $APP/server/stale.js ] || fail "stale code was not deleted"

echo "--- a failed build leaves the running service alone"
cp -a "$work/good" "$work/nobuild"; echo 'const (' >> "$work/nobuild/web/src/main.js"
pid="$(systemctl show -p MainPID --value $SVC)"
! "$work/nobuild/deploy/install-linux.sh" > "$work/out" 2>&1 || fail "a broken build deployed"
cat "$work/out"; grep -q "error during build" "$work/out" || fail "failed, but not in the build"
[ "$(systemctl show -p MainPID --value $SVC)" = "$pid" ] || fail "the service was restarted by a failed build"
healthy "failed build"; kept "failed build"

echo "--- a version that does not start is rolled back"
cp -a "$work/good" "$work/nostart"; echo 'process.exit(1);' >> "$work/nostart/server/src/config.js"
! "$work/nostart/deploy/install-linux.sh" > "$work/out" 2>&1 || fail "a broken server deployed"
cat "$work/out"; grep -q "was rolled back" "$work/out" || fail "failed, but not rolled back"
healthy rollback; kept rollback
! grep -qx 'process.exit(1);' $APP/server/src/config.js || fail "the broken code is still in place"
done_ok=1
echo "installer OK"
