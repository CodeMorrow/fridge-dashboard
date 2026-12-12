# Fridge Dashboard

Touchscreen family dashboard for a 15.6" Android photo frame, served by a small home server.

## Run

```
npm install
npm run dev     # server on :8080 (node --watch) + Vite on :5173, /api proxied
npm test        # server and web tests
npm run build && npm start   # production-style: server serves web/dist
```

Requires Node 24+. Secrets go in `server/.env` (copy `server/.env.example`); never commit it.
Phase 0 serves mock data from `server/mock/state.json`.

## Demo flags (query string)

`?view=home|night|month|forecast|list|keyboard`, `?list=groceries|todos`, `?theme=light|dark`, `?game=husker|packer`, `?season=christmas|newyear|thanksgiving|valentines|easter|mothers|memorial|fathers|july4|labor|halloween`, `?now=2026-10-21T21:42:00-05:00`, `?sheet=event|day|edit`, `?text=Oat` (keyboard). The mock server pins "now" to the sample week (Wed Oct 21 2026, 7:42 AM); set `MOCK_NOW=real` for the live clock. With `?view=` the idle auto-return is off.

The page lays out on a 1280-wide stage and scales to the screen, so 1280x720, 1920x1080 and other 16:9 sizes look the same.

## Real data (Phase 2)

Set in `server/.env` (see `.env.example`): `WEATHER=live` for Open-Meteo (in the US the National Weather Service forecast is laid over it for days 1 to 7: its sky words, highs, lows and rain chance; if NWS is down, Open-Meteo alone is shown), `ICAL_URLS=Name=url,...` for Google Calendar (each name different, case ignored; unnamed entries become Calendar, Calendar 2, ...). Without them the server serves the sample week. With either one set, the real clock is used. `GET /api/health` reports each source as `ok`, `stale`, `down` or `mock`. NWS asks for a contact in each request and may block generic ones: set `NWS_CONTACT=you@example.com` (optional; sent only to api.weather.gov). Open-Meteo is free for non-commercial use only ([terms](https://open-meteo.com/en/terms)).

## Todoist (Phase 3)

1. Create a Todoist account (free plan is enough), make projects "Groceries" and "To-dos", share both with your partner.
2. Put the API token in `server/.env` as `TODOIST_TOKEN` (Settings > Integrations > Developer).
3. `npm run todoist:projects` lists your projects with their IDs; copy the two into `TODOIST_GROCERIES_ID` and `TODOIST_TODOS_ID`.
4. Restart the server. `GET /api/health` shows `lists: ok`. Without these three settings the page uses sample lists.

The page shows open tasks plus today's completed ones (struck through, tappable to undo), so a check-off on a phone shows up on the fridge within about 30 seconds. Writes from the fridge appear in the Todoist apps right away.

## Calendar edits

The frame can add, edit and delete events on the calendars named in `server/displays.json` "people" (never on team schedules) through the Google Calendar API. Reads still come from the secret iCal addresses in `ICAL_URLS`; each person's Google calendar ID is read from that address, so there is nothing extra to list. Without a live calendar, edits change the sample week (reset on restart). With live calendars but no Google sign-in, edits are refused (`503`).

Only John's Google account signs in. Mary shares her calendar with John's account with "Make changes to events", so edits made on the frame are saved as John. One-time setup:

1. In Google Cloud, create a project, turn on the Google Calendar API, and create an OAuth client of type **Desktop app**.
2. On the OAuth consent screen, publish the app to **In production** (no verification needed for one user). In Testing mode Google expires the sign-in after 7 days. Signing in shows an "unverified app" warning once: continue past it.
3. On the laptop, put `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `server/.env` (or the environment) and run `node tools/google-signin.js`. Open the address it prints, sign in with John's account, continue past the warning and allow calendar access. The terminal then prints `GOOGLE_REFRESH_TOKEN=...` (scope `calendar.events` only; the address is only reachable from the laptop and stops waiting after 5 minutes).
4. Put `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_REFRESH_TOKEN` in the mini's `server/.env` and restart the service. All three are credentials.

If edits start failing with "sign in again", the refresh token was revoked (password change, or access removed in the Google account's security settings): repeat step 3. After a write the server re-reads the iCal feeds, but Google's iCal feed can lag the API, so a change may take a few minutes to show.

## Countdowns

The header shows a chip like "Christmas in 24 days" starting 30 days out. Major US holidays are built in (edit `HOLIDAYS` in `server/src/holidays.js` to add or drop one). To count down to a calendar entry, put `#countdown` anywhere in its description (notes) in Google Calendar; the title stays as is. A repeating entry counts down to its next date. Only the first 500 characters of the description are read, so put the tag near the start. The header has room for two chips, shared with the game-day and trash chips, so the soonest ones win.

## Sections and layouts

Todoist sections show as stores on the Groceries screen. The layout follows the Todoist project's own layout (list -> grouped under headers, board -> side-by-side columns, calendar -> grouped by due date); sub-tasks sit under their parent. Force one per list in `server/displays.json`: `"listLayout": { "groceries": "columns" }` (`grouped`, `columns`, `agenda`, or `auto`). Items added from the fridge go to the store chosen on the screen; the pencil moves an item to another store.

## Weather icons
The weather pictures are from [Weather Icons](https://github.com/erikflowers/weather-icons) by Erik Flowers (SIL OFL 1.1), split into parts so the sun, rain and bolt can be colored. `web/src/weather-icons.js` is generated: `python3 tools/weather-icons/gen.py <weather-icons>/svg > web/src/weather-icons.js` (steps and license in `tools/weather-icons/`). Every third-party licence in the page (DM Sans, Weather Icons, Noto Emoji) is in `web/public/THIRD-PARTY.txt`, served at `/THIRD-PARTY.txt`; update it with the `tools/` copies. `GLYPH` in `web/src/icons.js` says which glyph each icon name uses.

## Holiday themes
The screen wears a holiday's colors and picture: Christmas Dec 1-25, New Year Dec 26-Jan 7, Thanksgiving week (Monday to Saturday around the 4th Thursday), and Valentine's Day, Easter, Mother's Day, Memorial Day, Father's Day, the Fourth of July, Labor Day and Halloween on their own day. The rules and colors are in `web/src/season.js` (the page's own clock decides, so `?now=` works; a test keeps the dates equal to `server/src/holidays.js`). A holiday beats a team's game-day colors; today's game keeps its logo sticker and tag. The pictures are [Noto Emoji](https://github.com/googlefonts/noto-emoji) by Google (Apache 2.0); `web/src/season-icons.js` is generated: see `tools/season-icons/gen.py` for the steps and `tools/season-icons/LICENSE.txt` for the license.

## Tests

`npm test` runs the server tests (the calendar adapter tests run a second time under `TZ=Asia/Tokyo` to prove they don't depend on the server's time zone) and the front-end logic tests. `npm run e2e` builds the page and drives headless Chrome through the real screens (taps, sizes, timing, sections, auto-close); set `CHROME=/path/to/chrome` if it isn't the macOS default.

## Request safety (no login, LAN only)

Writes must send the `x-dashboard: 1` header and a JSON body, so a web page on another site can't change your lists. Requests addressed to an unknown host *name* are refused (`ALLOWED_HOSTS` adds names). Calendar, Google sign-in and Todoist secrets never appear in responses, logs or error messages.

## Display profile knobs (`server/displays.json`)

- `stageWidth` (default 1280): the page is laid out this many px wide and scaled to the screen. A smaller number makes everything bigger on screen; tune on the real frame in Phase 5.
- `teams`: `[{ "id": "husker", "calendar": "Huskers", "priority": 1 }, { "id": "packer", "calendar": "Packers", "priority": 2 }]` links a team schedule feed to a team. Add the team's schedule calendar to `ICAL_URLS` under that name (`Huskers=https://...`; the name is matched ignoring case): every event in it is a game and gets `"team": "husker"` in the calendar data. `id` must be a `gameDay` key (its colors); the lower `priority` wins a day with two games. Another team (Creighton, Cubs, ...) is one more `gameDay` entry, one more `teams` entry and one more `ICAL_URLS` name. Checked at start: a bad list stops the server with a message naming the field. Changing it needs a restart.
- `people`: `[{ "calendar": "Family", "light": "#7A4CC9", "dark": "#B596FF" }, { "calendar": "John", ... }]` gives each person's calendar a color: a 4px stripe down the left of its events on the week and its chips on the month (game tags keep their team colors). `calendar` is an `ICAL_URLS` name (any case); `light`/`dark` are the stripe in each theme. A calendar not listed gets no stripe. Colors are re-read on reload, but which calendars can be edited is read once at start (with `ICAL_URLS`): after adding, removing or renaming a person, restart the service. Until then a new or renamed person's saves are refused (`unknown calendar`) and a removed person's calendar can still be edited. An event that is on several calendars (same title, start and end) shows once, with one stripe per person side by side, Family first; its sheet lists every calendar. Team games are never folded.
- `gameSchedule`: `[{ "date": "2026-11-28", "team": "husker" }]` adds a game by hand (fallback for a team without a feed): same tint, tag and accent as a feed game. `team` must be in `teams`.
- `gameDay.<id>`: `light` / `dark` (the accent on that team's game day, and its tint on the week and month), optional `soft` `{ "light", "dark" }` (the pale tint; mixed from the color when left out), `label` (the header chip, "Husker game day") and `tag` (the day tag, "Husker game").
- Team logos: put `server/team-logos/<team id>.png` (`husker.png`, `packer.png`; PNG, WebP or SVG content all work) on the server. They show beside the day tag in the week, in the corner of the month cell, and next to the header chip on game day. A team without a file just shows no logo. The folder is git-ignored: these are your own files.
- `listLayout`, `quickAdd`, `theme`, `accent`, `gameDay`: see earlier sections.
- Demo flag `?idle=3` shortens the 60 s auto-return for demos and tests.

## Todoist request budget

The server caches each list for 55 s, so every display polling within the same minute shares one fetch. One display costs about 4 Todoist requests a minute (open + completed-today for each of 2 lists), plus about 1 more every 5 minutes for sections and layout. Made-up item ids can force at most one extra reload per list every 30 s.

## Workflow

Work happens in pull requests: one task per branch, small commits that each build and pass `npm test`, the PR template filled in, CI green, and a review before merge (never straight to `main`, and never merged by the author without independent review or the owner's approval). New or changed screens are mocked on the design canvas first; see `design/README.md`.

## Who can change the lists and calendars (read this before the frame goes on the network)

The dashboard has no login, by design: it is meant for an isolated segment of the home network (the frame's own guest network). **Any device that can reach the server can add, rename, check off and delete items in the shared Todoist lists, and add, change and delete events on the people's Google calendars once calendar edits are signed in; a delete cannot be undone from the dashboard.** What is in place: writes must come from the dashboard page itself (a custom header, JSON bodies; other web pages cannot forge them), requests addressed to unknown host names are refused, and each client may make at most `WRITE_LIMIT` changes a minute (default 30; the frame counts as one client, so that is the household's budget there). The limit is per IP address: behind a reverse proxy every device shares one budget, and an IPv6 client can rotate through the addresses of its /64 to get a fresh one, so run the server without a proxy. What is not: authentication. Keep the frame and the server off any network that guests use.

## Install on the Mac mini (Ubuntu Server 26.04)

Read `deploy/PREFLIGHT.md` first. On the mini, from a checkout of this repo:

```
sudo deploy/install-linux.sh
```

It installs Node, creates a `fridge` user, copies the code to `/opt/fridge-dashboard`, builds it and starts a systemd service that restarts itself. It keeps `server/.env` between runs; fill it in on the mini (secrets live there only) and set `HOST` to the mini's LAN address. To also set up the firewall, pass both networks (and keep a second SSH session open): `sudo SSH_ALLOW=192.168.1.0/24 APP_ALLOW=192.168.50.0/24 deploy/install-linux.sh`. SSH key-only login is a manual step after you have confirmed your key works. The script refuses to enable the firewall if a current SSH session is outside `SSH_ALLOW`. Re-running replaces the code but keeps `server/.env`, `server/data/` (the dinners entered on the dashboard; the only folder the service may write) and `server/team-logos/` (copy your logos to `/opt/fridge-dashboard/server/team-logos/`); `server/displays.json` comes from the checkout, so commit profile changes there rather than editing the copy in `/opt`. It keeps a copy of the code in `/opt/fridge-dashboard.prev` (code only, about 3 MB): the last version that passed its health check (on the first run, whatever was running). If the new version fails its health check, or anything fails between stopping the service and that check, it puts the copy back, restarts it and still exits with an error ("rolled back"). Not rolled back: the Node version, the systemd units, and anything a new version wrote to `server/data`. A first install has no copy to fall back to.

## Running it: reboot, restore, rotate secrets

The service is `fridge-dashboard` (systemd, user `fridge`, code in `/opt/fridge-dashboard`, secrets in `/opt/fridge-dashboard/server/.env`).

**Check it.** From any machine on an allowed network: `curl http://<mini-ip>:8080/api/health` (use your `PORT`). Each source shows `ok`, `stale`, `down` or `mock`; `google` (calendar edits) shows `ok`, `expired`, `unknown` or `off`, and `attention` lists what a person must fix. The server checks the Google sign-in every 6 h, and a failed one also shows as a note on the frame's home and night screens. After a reboot give it a minute: a source can show `down` until its first fetch. On the mini: `systemctl status fridge-dashboard` and `journalctl -u fridge-dashboard -n 50`; errors on the frame's page show there too, as `page: [<view> <file>:<line:col>] <message>` (each once per page load).

**Reboot or restart.** `sudo reboot` is safe: the service starts by itself. The frame stays on its page, shows its offline state while the server is down, and picks the data back up on its own within about a minute; no reload or tap is needed. To restart only the service: `sudo systemctl restart fridge-dashboard`. Do this after every change to `server/.env`.

**Hang watchdog.** A crash restarts the service by itself (`Restart=always`); a hung one does not. `fridge-dashboard-watchdog.timer` runs `deploy/watchdog.sh` every 5 minutes: if the service is running but `/api/health` does not answer twice, 30 s apart, it restarts it. Restarts are logged: `journalctl -u fridge-dashboard-watchdog`.

**Nightly backup.** A systemd timer (`fridge-dashboard-backup.timer`, 03:30; a run missed while the mini was off happens at next boot) runs `deploy/backup.sh`, which writes `server/.env`, `server/displays.json`, `server/team-logos/` and `server/data/` to a root-only `fridge-backup-<date>.tar.gz` in `/var/backups/fridge-dashboard` and keeps the newest 14. Point it at the hard drive by installing with `sudo BACKUP_DIR=/mnt/<drive>/fridge deploy/install-linux.sh` (later re-runs keep it). Mount the drive first (fstab with `nofail`) and create the folder; use a subfolder, not the mount point itself, so an unmounted drive shows up as a missing folder. The installer refuses a missing custom `BACKUP_DIR` unless `BACKUP_CREATE_DIR=1`, and refuses one that is an fstab mount point with nothing mounted on it, and the nightly job refuses to run if it is missing (so an unmounted drive fails loudly instead of filling the root disk); `BACKUP_CREATE_DIR=1` skips only the missing-folder check (in the installer or a manual `backup.sh` run); the installer's fstab check still applies; the nightly unit never sets it. Run it now: `sudo systemctl start fridge-dashboard-backup`; results: `journalctl -u fridge-dashboard-backup -n 20`; next run: `systemctl list-timers fridge-dashboard-backup.timer`. To restore (from `/opt/fridge-dashboard` or a checkout): `sudo systemctl stop fridge-dashboard`, `sudo deploy/restore.sh <archive>`, `sudo systemctl start fridge-dashboard`. The script refuses an archive holding anything but those files (or links), sets the installer's owners and modes, and adds and overwrites without deleting (a logo added since the backup stays). Try it once without touching the live install: checklist step 6b.

**Back these up off the mini** (the nightly backup stays on the mini, so it does not survive a dead disk): `server/.env` (iCal URLs, Todoist token and project IDs, `HOST`, `PORT`; a password manager works) and any files in `server/team-logos/` (they are git-ignored, so they exist only on the mini). Nothing in Todoist or Google Calendar is lost if the mini dies; it holds only configuration.

**Restore after a wipe or a dead disk.**
1. Install Ubuntu Server 26.04 (x86-64), clone this repo and run `sudo deploy/install-linux.sh`. Pass `SSH_ALLOW` and `APP_ALLOW` again to get the firewall back (see above), and redo key-only SSH login by hand.
2. The installer creates `server/.env` from the example. Put your backup over it (mode 600, owner `fridge`) or fill it in, then `sudo systemctl restart fridge-dashboard`. If you only lost the Todoist project IDs: with the token in that `.env`, run `npm run todoist:projects` from `/opt/fridge-dashboard`.
3. Logos: `sudo mkdir -p /opt/fridge-dashboard/server/team-logos`, copy the files in, and keep them world-readable (644).
4. The frame's URL uses the mini's IP, and `HOST` is the mini's LAN address. Give the mini a DHCP reservation so they do not change; if the address did change, update `HOST` and the frame's URL.
5. Check `/api/health`.

**Rotate a secret.** Edit `/opt/fridge-dashboard/server/.env` with `sudoedit` (a file copied over it as root loses its `fridge` owner, and the service can then not read it), then restart the service and check `/api/health`.
- *Todoist token:* Todoist > Settings > Integrations > Developer, generate a new token, replace `TODOIST_TOKEN`.
- *Google Calendar iCal URL (Google calendars only; team feeds have nothing to reset):* in Google Calendar, open the calendar's settings > Integrate calendar > "Reset" the secret address, then replace that entry in `ICAL_URLS`. The old URL stops working at once.
- Do this right away if a URL or token was pasted somewhere it should not be.

**Before the mini goes to someone else.** The disk holds the family's calendar addresses, tokens and dinner history, and deleting files on an SSD does not erase them. So do both:
1. Retire every secret, wipe or no wipe: reset each calendar's secret iCal address (above), regenerate the Todoist token (above), remove this app's access in the Google account's security settings (third-party connections), and reset the client secret or delete the OAuth client in Google Cloud Console (`GOOGLE_CLIENT_SECRET`).
2. Reinstall with a full disk erase (Ubuntu installer, "Erase disk"; or `sudo blkdiscard` / an NVMe format from a USB stick). If you can't, at least: note a custom backup folder first (`grep BACKUP_DIR /etc/systemd/system/fridge-dashboard-backup.service`), `sudo systemctl disable --now fridge-dashboard fridge-dashboard-backup.timer fridge-dashboard-watchdog.timer`, delete `/opt/fridge-dashboard`, `/opt/fridge-dashboard.prev`, any checkout or stray `.env` copy (an scp'd one in your home folder), the backup folder (every archive holds `.env`), your shell history and your own keys in `~/.ssh/authorized_keys`, then clear the logs: `sudo journalctl --rotate && sudo journalctl --vacuum-time=1s` (and `/var/log/syslog*` if present).
