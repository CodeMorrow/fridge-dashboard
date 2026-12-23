# Phase 4 pre-flight: Mac mini (Late 2014) to a headless Linux server

Decision (Nov 19, 2026): the dashboard runs on the spare Mac mini. It becomes a headless Linux server: no macOS, no desktop. It may also serve family photos later; if so, keep a second copy of the photos on an external drive.

Rule for the whole phase: you are at the machine, we stop at the first surprise, and nothing is erased until you say go.

## A. In macOS, before anything is erased
1. Hardware: `system_profiler SPHardwareDataType SPStorageDataType SPNetworkDataType` and `diskutil list`. Note model, serial, RAM (16 GB expected), Wi-Fi chip, flash size.
2. Power: `pmset -g | grep autorestart`. If 0, run `sudo pmset -a autorestart 1`.
3. Copy off anything worth keeping. The installer erases both Fusion Drive disks. Confirm the copy opens.
4. Sign out of iCloud and Find My Mac; deauthorize Music/iTunes.
5. Write down both MAC addresses (Ethernet for the DHCP reservation), router address and subnet.

## B. Have on hand
- USB stick, 8 GB or more, for the installer.
- Wired keyboard, display with the right adapter, Ethernet cable (no Wi-Fi during install).
- Optional: a USB Wi-Fi adapter. The built-in Broadcom chip usually needs an out-of-tree driver that may not build on the 26.04 kernel (unverified on this unit).
- A second computer with SSH.
- Optional: an external drive for photo or backup copies. If backups go there, mount it first (fstab with `nofail`); the installer creates the backup folder once, and the nightly job fails if the folder is missing rather than writing to the root disk.

## C. Carry over
- `server/.env` (iCal URL, Todoist token and project IDs, coordinates, PORT). Never printed; copied over SSH.
- `server/displays.json` and any local config changes. Write limit default is 60 a minute (one frame is one IP).

## D. Decisions needed first
1. ~~Debian or Ubuntu~~ Decided: **Ubuntu Server 26.04 LTS**.
2. Dashboard port (`.env.example` says 8080).
3. Login or per-display token: later, after the frame works. Once `ufw` is in place (E.2) it limits which networks can reach the server, not which devices: any device on an allowed network can edit lists.
4. Disk use: flash drive for the system, hard drive for nightly backups and, if wanted, photos.

## E. To build as PRs before the wipe
1. `deploy/install-linux.sh`: Node 24 LTS, `fridge` user, `/opt/fridge-dashboard`, `npm ci`, web build, `npm prune --omit=dev`, systemd unit with `Restart=always`.
2. `ufw`: SSH from the main network, dashboard port from the frame's network, SSH key login only.
3. Nightly backup job.
4. Operations guide (`OPERATIONS.md`): reboot, restore, rotate secrets.

## F. After install
1. `/api/health` answers from another machine; calendar, weather and Todoist show real data.
2. Reboot test with nobody logged in.
3. Power-pull test (auto-restart may not hold on Linux; research `setpci` for this model if not; unverified).
4. Fixed IP by DHCP reservation; the frame's network reaches the port.
5. The 3 AM reload lands on a live page.
