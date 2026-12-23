# Phase 4 checklist: sections A (before the wipe) and F (after install)

Companion to `PREFLIGHT.md`. You are at the machine; stop at the first surprise; nothing is erased until you say go.
`<mini>` = the mini's LAN address, `<port>` = `PORT` in `server/.env` (default 8080).

## A. In macOS, before anything is erased

- [ ] **Hardware.** `system_profiler SPHardwareDataType SPStorageDataType SPNetworkDataType` and `diskutil list`. Write down model, serial, RAM, Wi-Fi chip, flash size (keep these notes outside the repo).
- [ ] **MAC addresses.** `ifconfig en0 | grep ether` and `ifconfig en1 | grep ether` (or System Settings > Network). Mark which is Ethernet: it gets the DHCP reservation. Also note the router address and subnet (`netstat -nr | grep default`).
- [ ] **Auto-restart.** `pmset -g | grep autorestart`. If 0: `sudo pmset -a autorestart 1`.
- [ ] **Copy off anything worth keeping** (the installer erases both Fusion Drive disks). Open the copy and check it. Photos: keep a second copy on an external drive.
- [ ] **Carry-over files**, copied somewhere off the mini (a password manager works for `.env`): `server/.env`, `server/displays.json` if you changed it locally (commit it to the checkout: the installer copies it from there, not from `/opt`), the files in `server/team-logos/`.
- [ ] **Sign out** of iCloud and Find My Mac; deauthorize Music/iTunes.
- [ ] **Gear on hand:** USB stick (8 GB+) with the Ubuntu Server 26.04 installer, wired keyboard, display with adapter, Ethernet cable, a second computer with SSH. Optional: USB Wi-Fi adapter, external drive.
- [ ] **Decisions made:** dashboard port; which drive holds nightly backups (mount it, create the folder, then pass `sudo BACKUP_DIR=/mnt/<drive>/fridge deploy/install-linux.sh`, or add `BACKUP_CREATE_DIR=1` to have it created); whether to also copy backups off the mini.
- [ ] **Say "go".** Only now does the erase start.

## F. After install

Install itself: `sudo deploy/install-linux.sh` from a checkout (add `SSH_ALLOW` and `APP_ALLOW` for the firewall; see `OPERATIONS.md`). Then fill in `/opt/fridge-dashboard/server/.env` (`sudoedit`), set `HOST` to the mini's LAN address (the default `127.0.0.1` answers only on the mini itself), restore logos (644), and `sudo systemctl restart fridge-dashboard`.

- [ ] **1. Health from another machine.** `curl http://<mini>:<port>/api/health`. Each source should read `ok` (not `down`, `stale` or `mock`). Open the page: calendar, weather and Todoist show real data. Allow a minute after a restart.
- [ ] **1b. Sandbox.** The unit blocks some system calls (`SystemCallFilter`, set in `deploy/install-linux.sh`) and restricts a few other things. A blocked call fails with EPERM. On a default Ubuntu 26.04 nothing logs the denial (systemd, the kernel and journald's audit collection are all silent; checked in a VM), so a clean journal proves little. It usually shows as a source stuck at `down` or `stale`, and Node can abort on some failures, so a crash is possible too.
  - Check: `systemctl show -p NRestarts fridge-dashboard` reads 0 (it counts only since the last restart) and step 1 passes with real data (calendar, weather and Todoist all `ok`).
  - If step 1 fails: `sudo journalctl -u fridge-dashboard` for `Operation not permitted` or `EPERM` (only if the app prints the error). `systemd-analyze syscall-filter` lists what each syscall group holds.
  - To test whether the syscall list is the cause: `sudo systemctl edit fridge-dashboard`, add `[Service]` and an empty `SystemCallFilter=` line, save, `sudo systemctl restart fridge-dashboard`, recheck. **The syscall list is now off (the other restrictions, such as `RestrictAddressFamilies`, still apply); undo this before you finish.**
  - If it now works: find the blocked group by trying the groups from `systemd-analyze syscall-filter` one at a time. If it is outside `@system-service`, add it to the `SystemCallFilter=@system-service` line. If it is in `@privileged` or `@resources`, drop that group from the `SystemCallFilter=~@privileged @resources` line (this also allows the group's other calls; deny them by name instead if you can). Make the edit in the checkout's `deploy/install-linux.sh` and re-run the installer (it takes minutes, keeps `server/.env`, and stops the service only for the final copy, after the build; the drop-in still applies, so the service comes back unfiltered). Then `sudo systemctl revert fridge-dashboard` and `sudo systemctl restart fridge-dashboard`, and recheck step 1 and `NRestarts`.
  - If it still fails: the syscall list is not the cause (it may be another restriction in the unit, or the feed URL, token or DNS). Run `sudo systemctl revert fridge-dashboard` and `sudo systemctl restart fridge-dashboard`.
- [ ] **2. Reboot test, nobody logged in.** `sudo reboot`, wait a minute, repeat check 1 from another machine. `systemctl status fridge-dashboard` should say active.
- [ ] **3. Power-pull test.** Pull the plug, plug it back in, and see whether it boots on its own and the dashboard answers. If it stays off, auto-restart did not hold on Linux; researching `setpci` for this model is the known next step (unverified).
- [ ] **4. Fixed IP.** Set the DHCP reservation for the Ethernet MAC from section A. Confirm `<mini>` did not change, `HOST` in `.env` matches it, and the frame's network reaches the port.
- [ ] **5. The 3 AM reload.** After a night, confirm the frame shows a live page, not an error. If not: `journalctl -u fridge-dashboard --since "02:50" --until "03:15"`.
- [ ] **6. Nightly backup.** `sudo systemctl start fridge-dashboard-backup`, then `journalctl -u fridge-dashboard-backup -n 20` and `sudo ls -l <BACKUP_DIR>` (one root-only `.tar.gz`) and `sudo ls -l server/data/last-backup` (dated just now; the frame shows "The nightly backup didn't run" when it is over 26 h old). `systemctl list-timers fridge-dashboard-backup.timer` shows the 03:30 run. Not yet tested on a real mini.
- [ ] **6b. Restore drill** (once, and after changing what is backed up). From `/opt/fridge-dashboard`, restore the newest archive into a scratch folder, not the live install:
  `d=$(sudo mktemp -d) && sudo mkdir "$d/server"; sudo APP_DIR="$d" deploy/restore.sh "$(sudo sh -c 'ls -1 <BACKUP_DIR>/fridge-backup-*.tar.gz | tail -1')"; sudo ls -laR "$d/server"; sudo diff "$d/server/.env" server/.env; sudo diff -r "$d/server/data" server/data; sudo diff -r "$d/server/team-logos" server/team-logos; sudo rm -rf "$d"`
  Expect: `.env` is `-rw------- fridge`, `data` is `drwx------ fridge`, logos and `displays.json` are `-rw-r--r-- root`, and the diffs print nothing (a dinner saved since 03:30 is the only expected difference). The last command removes the scratch copy of `.env`.
- [ ] **6c. Hang watchdog.** `systemctl list-timers fridge-dashboard-watchdog.timer` shows a run every 5 min. Simulate a hang: `sudo systemctl kill -s STOP fridge-dashboard` (freezes it, still "active"), wait up to 8 min, then `journalctl -u fridge-dashboard-watchdog -n 5` says "restarting" and `/api/health` answers again.
- [ ] **6d. Rollback drill** (once, and after changing `install-linux.sh`). Deploy a version that cannot start and check that the installer puts the old one back. The dashboard is down for about a minute. On the mini, in a git checkout with no other changes:
  `echo "throw new Error('rollback drill');" >> server/src/index.js; sudo deploy/install-linux.sh; git checkout server/src/index.js`
  Expect: the build succeeds, the health check fails, then `the new version failed: putting the previous one back`, `Service is up (previous version).` and `ERROR: deploy FAILED and was rolled back`. Check 1 passes again, and `grep -c 'rollback drill' /opt/fridge-dashboard/server/src/index.js` prints 0. If the service stays down, run the installer again from the clean checkout.
- [ ] **7. Firewall and SSH** (if enabled). `sudo ufw status`: SSH only from `SSH_ALLOW`, the port only from `APP_ALLOW`. Only after confirming your key works, switch SSH to key-only by hand.
