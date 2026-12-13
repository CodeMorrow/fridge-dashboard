# Operations

Installing, checking, backing up, restoring and retiring the server on the Mac mini. Setup and configuration are in the [README](../README.md).

## Install (Ubuntu Server 26.04)

Read `PREFLIGHT.md` first, then work through `CHECKLIST.md`. On the mini, from a checkout of this repo:

```
sudo deploy/install-linux.sh
```

It installs Node, creates a `fridge` user, copies the code to `/opt/fridge-dashboard`, builds it and starts a systemd service that restarts itself. It keeps `server/.env` between runs; fill it in on the mini (secrets live there only) and set `HOST` to the mini's LAN address. To also set up the firewall, pass both networks (and keep a second SSH session open): `sudo SSH_ALLOW=192.168.1.0/24 APP_ALLOW=192.168.50.0/24 deploy/install-linux.sh`. SSH key-only login is a manual step after you have confirmed your key works. The script refuses to enable the firewall if a current SSH session is outside `SSH_ALLOW`. Re-running replaces the code but keeps `server/.env`, `server/data/` (the dinners entered on the dashboard; the only folder the service may write) and `server/team-logos/` (copy your logos to `/opt/fridge-dashboard/server/team-logos/`); `server/displays.json` comes from the checkout, so commit profile changes there rather than editing the copy in `/opt`. It keeps a copy of the code in `/opt/fridge-dashboard.prev` (code only, about 3 MB): the last version that passed its health check (on the first run, whatever was running). If the new version fails its health check, or anything fails between stopping the service and that check, it puts the copy back, restarts it and still exits with an error ("rolled back"). Not rolled back: the Node version, the systemd units, and anything a new version wrote to `server/data`. A first install has no copy to fall back to.

Other settings for the scripts, all optional: `APP_DIR` (install folder, for the installer, backup and restore), `NODE_VERSION` and `NODE_SHA256` (the pinned Node build), `FORCE_FW=1` (skips the SSH lockout guard; avoid), `KEEP` (backups kept, default 14), `RETRY_S` (watchdog wait, default 30), `OWNER` (restore's file owner, default `fridge`).

## Running it: reboot, restore, rotate secrets

The service is `fridge-dashboard` (systemd, user `fridge`, code in `/opt/fridge-dashboard`, secrets in `/opt/fridge-dashboard/server/.env`).

**Check it.** From any machine on an allowed network: `curl http://<mini-ip>:8080/api/health` (use your `PORT`). Each source shows `ok`, `stale`, `down` or `mock`; `google` (calendar edits) shows `ok`, `expired`, `unknown` or `off`, and `attention` lists what a person must fix (for example a sign-in to redo, a nightly backup more than 26 h old, or a Todoist token that was refused). The server checks the Google sign-in every 6 h, and a failed one also shows as a note on the frame's home and night screens. After a reboot give it a minute: a source can show `down` until its first fetch. On the mini: `systemctl status fridge-dashboard` and `journalctl -u fridge-dashboard -n 50`; errors on the frame's page show there too, as `page: [<view> <file>:<line:col>] <message>` (each once per page load).

**Reboot or restart.** `sudo reboot` is safe: the service starts by itself. The frame stays on its page, shows its offline state while the server is down, and picks the data back up on its own within about a minute; no reload or tap is needed. To restart only the service: `sudo systemctl restart fridge-dashboard`. Do this after every change to `server/.env`.

**Hang watchdog.** A crash restarts the service by itself (`Restart=always`); a hung one does not. `fridge-dashboard-watchdog.timer` runs `deploy/watchdog.sh` every 5 minutes: if the service is running but `/api/health` does not answer twice, 30 s apart, it restarts it. Restarts are logged: `journalctl -u fridge-dashboard-watchdog`.

**Nightly backup.** A systemd timer (`fridge-dashboard-backup.timer`, 03:30; a run missed while the mini was off happens at next boot) runs `deploy/backup.sh`, which writes `server/.env`, `server/displays.json`, `server/team-logos/` and `server/data/` to a root-only `fridge-backup-<date>.tar.gz` in `/var/backups/fridge-dashboard` and keeps the newest 14. Point it at the hard drive by installing with `sudo BACKUP_DIR=/mnt/<drive>/fridge deploy/install-linux.sh` (later re-runs keep it). Mount the drive first (fstab with `nofail`) and create the folder; use a subfolder, not the mount point itself, so an unmounted drive shows up as a missing folder. The installer refuses a missing custom `BACKUP_DIR` unless `BACKUP_CREATE_DIR=1`, and refuses one that is an fstab mount point with nothing mounted on it, and the nightly job refuses to run if it is missing (so an unmounted drive fails loudly instead of filling the root disk); `BACKUP_CREATE_DIR=1` skips only the missing-folder check (in the installer or a manual `backup.sh` run); the installer's fstab check still applies; the nightly unit never sets it. Run it now: `sudo systemctl start fridge-dashboard-backup`; results: `journalctl -u fridge-dashboard-backup -n 20`; next run: `systemctl list-timers fridge-dashboard-backup.timer`. To restore (from `/opt/fridge-dashboard` or a checkout): `sudo systemctl stop fridge-dashboard`, `sudo deploy/restore.sh <archive>`, `sudo systemctl start fridge-dashboard`. The script refuses an archive holding anything but those files and folders (no links), sets the installer's owners and modes, and adds and overwrites without deleting (a logo added since the backup stays). Try it once without touching the live install: checklist step 6b.

**Back these up off the mini** (the nightly backup stays on the mini, so it does not survive a dead disk): `server/.env` (iCal URLs, Todoist token and project IDs, `HOST`, `PORT`; a password manager works) and any files in `server/team-logos/` (they are git-ignored, so they exist only on the mini). Nothing in Todoist or Google Calendar is lost if the mini dies. The dinners in `server/data/` are: they exist only on the mini and in its nightly backup.

**Restore after a wipe or a dead disk.**
1. Install Ubuntu Server 26.04 (x86-64), clone this repo and run `sudo deploy/install-linux.sh`. Pass `SSH_ALLOW` and `APP_ALLOW` again to get the firewall back (see Install above), and redo key-only SSH login by hand.
2. The installer creates `server/.env` from the example. Put your backup over it (mode 600, owner `fridge`) or fill it in, then `sudo systemctl restart fridge-dashboard`. If you only lost the Todoist project IDs: with the token in that `.env`, run `npm run todoist:projects` from `/opt/fridge-dashboard`.
3. Logos: `sudo mkdir -p /opt/fridge-dashboard/server/team-logos`, copy the files in, and keep them world-readable (644).
4. The frame's URL uses the mini's IP, and `HOST` is the mini's LAN address. Give the mini a DHCP reservation so they do not change; if the address did change, update `HOST` and the frame's URL.
5. Check `/api/health`.

**Rotate a secret.** Edit `/opt/fridge-dashboard/server/.env` with `sudoedit` (a file copied over it as root loses its `fridge` owner, and the service can then not read it), then restart the service and check `/api/health`.
- *Todoist token:* Todoist > Settings > Integrations > Developer, generate a new token, replace `TODOIST_TOKEN`.
- *Google Calendar iCal URL (Google calendars only; team feeds have nothing to reset):* in Google Calendar, open the calendar's settings > Integrate calendar > "Reset" the secret address, then replace that entry in `ICAL_URLS`. The old URL stops working at once.
- Do this right away if a URL or token was pasted somewhere it should not be.

**Before the mini goes to someone else.** The disk holds calendar addresses, tokens and saved dinners, and deleting files on an SSD does not erase them. So do both:
1. Retire every secret, wipe or no wipe: reset each calendar's secret iCal address (above), regenerate the Todoist token (above), remove this app's access in the Google account's security settings (third-party connections), and reset the client secret or delete the OAuth client in Google Cloud Console (`GOOGLE_CLIENT_SECRET`).
2. Reinstall with a full disk erase (Ubuntu installer, "Erase disk"; or `sudo blkdiscard` / an NVMe format from a USB stick). If you can't, at least: note a custom backup folder first (`grep BACKUP_DIR /etc/systemd/system/fridge-dashboard-backup.service`), `sudo systemctl disable --now fridge-dashboard fridge-dashboard-backup.timer fridge-dashboard-watchdog.timer`, delete `/opt/fridge-dashboard`, `/opt/fridge-dashboard.prev`, any checkout or stray `.env` copy (an scp'd one in your home folder), the backup folder (every archive holds `.env`), your shell history and your own keys in `~/.ssh/authorized_keys`, then clear the logs: `sudo journalctl --rotate && sudo journalctl --vacuum-time=1s` (and `/var/log/syslog*` if present).
