# Fridge Dashboard

A touchscreen family dashboard for a 15.6" Android photo frame on the fridge. It shows the week's calendar, a month view, the weather forecast, shared grocery and to-do lists, dinners, holiday countdowns and game days. At night it switches to a dim clock screen. The frame only runs a browser. A small Node server on a home Mac mini serves the page and talks to Google Calendar, Todoist and the weather services.

![Week view, light theme](design/week-light.png)

## Quick start

```sh
npm install
npm run dev     # server on :8080 (node --watch) + Vite on :5173, /api proxied
npm test        # server and web tests
npm run e2e     # builds the page and drives headless Chrome through the real screens
npm run build && npm start   # production-style: server serves web/dist
```

Requires Node 24+. With no configuration the server serves a sample week (`server/mock/state.json`), with "now" pinned to Wed Oct 21 2026, 7:42 AM. Set `MOCK_NOW=real` to use the live clock, or set it to an ISO time. For `npm run e2e`, set `CHROME=/path/to/chrome` if Chrome isn't at the macOS default path.

The page is laid out on a 1280-wide stage and scaled to fit the screen, so every 16:9 size looks the same.

## Configuration (`server/.env`)

Copy `server/.env.example` to `server/.env`. Never commit it: most values are credentials. Each source falls back to sample data when it isn't set. Once any live source (weather, calendars or Todoist) is set, the real clock is used.

| Key | What it does |
| --- | --- |
| `PORT`, `HOST` | Where the server listens (default `8080` on `127.0.0.1`, loopback only). Set `HOST` to the LAN address in production. |
| `WEATHER=live`, `LAT`, `LON`, `PLACE` | Open-Meteo forecast for `LAT`/`LON` (both required with `WEATHER=live`); `PLACE` is the name the forecast screen shows, left out, none shows. Days and times are America/Chicago. In the US, the National Weather Service forecast for days 1-7 is laid over it; if NWS is down, Open-Meteo alone is shown. NWS alerts for the same spot show on Home and the night screen: a warning as a red banner, a watch or advisory as a chip. Alerts are US only: elsewhere the "Weather alerts not loading" note stays up when `WEATHER=live`. |
| `NWS_CONTACT` | Optional contact sent only to api.weather.gov, which may block generic requests. |
| `ICAL_URLS` | `Name=url,...` (commas, or one per line inside quotes): each calendar's secret iCal address, plus team schedule feeds. Names are unique and matched ignoring case. Unnamed entries become Calendar, Calendar 2, and so on. A feed named `Trash` (a city pickup calendar) shows "Trash tonight" (with recycling and yard waste when the event names them) the day before each pickup. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` | Calendar edits (see below). All three or none. |
| `TODOIST_TOKEN`, `TODOIST_GROCERIES_ID`, `TODOIST_TODOS_ID` | Shared lists (see below). All three or none. |
| `WRITE_LIMIT` | Changes allowed per minute per client (default 60). |
| `ALLOWED_HOSTS` | Extra host names the server answers to, such as `fridge.local`. |

`GET /api/health` reports each source, weather alerts included, as `ok`, `stale`, `down` or `mock`. When alerts have not been read for 15 minutes the frame says "Weather alerts not loading".

Open-Meteo is free for non-commercial use only ([terms](https://open-meteo.com/en/terms)).

### Todoist

1. Create a Todoist account (the free plan is enough). Make projects "Groceries" and "To-dos" and share both with the household.
2. Put the API token in `TODOIST_TOKEN` (Settings > Integrations > Developer).
3. Run `npm run todoist:projects` to list the projects with their IDs, and copy the two IDs into `TODOIST_GROCERIES_ID` and `TODOIST_TODOS_ID`.
4. Restart the server. `/api/health` should show `lists: ok`.

The lists show open tasks plus today's completed ones, struck through; tap one to undo it. A check-off on a phone reaches the fridge within about two minutes (the page polls every 60 s), and changes made on the fridge show in the Todoist apps right away. Todoist sections show as stores on the Groceries screen. The layout follows the Todoist project's own layout: list becomes grouped, board becomes columns, calendar becomes grouped by due date. Items added on the fridge go to the store chosen on screen, and the pencil moves an item to another store.

The server caches each list for 55 s, so one display costs about 4 Todoist requests a minute, plus about 1 every 5 minutes for sections and layout.

### Calendar edits

The frame can add, edit and delete events on the people's calendars (`people` in `server/displays.json`), but never on team schedules. Edits go through the Google Calendar API, and reads still come from `ICAL_URLS`. Each calendar's ID is taken from its iCal address. Without live calendars, edits change the sample week and reset on restart. With live calendars but no Google sign-in, edits are refused (`503`).

One Google account signs in. Other people share their calendars with that account with "Make changes to events", so edits made on the frame are saved as that account. One-time setup:

1. In Google Cloud, create a project, turn on the Google Calendar API, and create an OAuth client of type **Desktop app**.
2. On the OAuth consent screen, publish the app to **In production**. One user needs no verification. In Testing mode, Google expires the sign-in after 7 days. Signing in shows an "unverified app" warning once; continue past it.
3. On a laptop, put `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `server/.env` and run `node tools/google-signin.js`. Open the address it prints, sign in, and allow calendar access. The terminal then prints `GOOGLE_REFRESH_TOKEN=...` (scope `calendar.events` only; the address is reachable only from the laptop and stops waiting after 5 minutes).
4. Put all three values in the server's `server/.env` and restart the service.

If edits start failing with "sign in again", the refresh token was revoked, either by a password change or by removing access in the Google account's security settings. Repeat step 3. Google's iCal feed can lag behind the API, so a change may take a few minutes to show.

## Display profile (`server/displays.json`)

- `stageWidth` (default 1280): the layout width in px before scaling. A smaller number makes everything bigger.
- `people`: `[{ "calendar": "Family", "light": "#7A4CC9", "dark": "#B596FF" }, ...]` gives each calendar (an `ICAL_URLS` name) a colored stripe on its events, one color per theme. Calendars not listed get no stripe and can't be edited. An event that appears on several calendars (same title, start and end) shows once, with one stripe per person. The first entry is the shared family calendar; with two or more others, home has an "Everyone" button that shows one person's schedule (their events, the family calendar, games and unlisted calendars) until tapped again or left idle; Month keeps the pick and has the same button to clear it. A new event starts on the picked person, and saving one they would not see drops the pick. Team games are never folded. Colors are re-read on reload, but which calendars can be edited is read once at start: restart after adding, removing or renaming a person (until then a new person's saves are refused with `unknown calendar`).
- `teams`: `[{ "id": "husker", "calendar": "Husker_football", "priority": 1 }, ...]` (two feeds may share an `id`) links a team's schedule feed (an `ICAL_URLS` name) to a `gameDay` entry. Every event in that feed is a game. An optional `sport` (an emoji) leads that feed's game tags on the week and month. The lower `priority` wins a day with two games. To add a team, add one `gameDay` entry, one `teams` entry and one `ICAL_URLS` name.
- `gameDay.<id>`: `light` and `dark` (the accent and tint on game day), optional `soft` `{ light, dark }` (the pale tint), `label` and `tag` (the day tag; `label` is used if there is no `tag`).
- `gameSchedule`: `[{ "date": "2026-11-28", "team": "husker" }]` adds a game by hand, for a team without a feed.
- `listLayout`: `{ "groceries": "columns" }` forces a list's layout (`grouped`, `columns`, `agenda` or `auto`).
- `accent`: `{ light, dark }`, the default accent color for each theme (required).
- `theme`: `{ "source": "sun", "fallback": { "darkStart": "21:00", "darkEnd": "06:00" } }` switches to dark at sunset and back at sunrise, with fixed hours as the fallback.
- `quickAdd`: the quick-add chips on the grocery list and keyboard.

Team logos go in `server/team-logos/<team id>.png` (PNG, WebP or SVG content). They show beside the game tag on the week, in the month cell and in the home header. A team without a file shows no logo. This folder is git-ignored. The server checks `displays.json` at startup, and a bad entry stops it with a message naming the field. After startup, an invalid edit is ignored and the last good copy keeps being served.

## Countdowns and holiday themes

The header shows a chip like "Christmas in 24 days" starting 30 days out. Major US holidays are built in (`HOLIDAYS` in `server/src/holidays.js`). To count down to a calendar event, put `#countdown` near the start of its description in Google Calendar. Only the first 500 characters are read. The header shows one chip: the next event or game within 2 hours (whichever starts first), else a heads-up (trash), else today's later game ("Packer game in 5 h"), else from 7 PM tomorrow's first event, else the soonest countdown. On the same day, a calendar countdown beats a holiday.

An event titled "Name's birthday" puts balloons and confetti on the home screen that day, and a "Happy birthday" chip (after the next event and heads-ups).

An event titled "Our anniversary" (or "Our 10th anniversary") turns today's card gold with a sparkle, and shows a gold "Happy anniversary!" chip (after the next event and heads-ups, like the birthday one). With "Since 2023" in the event's notes the chip counts the years ("Happy 4th anniversary!" in 2027).

On holidays the screen takes on the holiday's colors and picture: Christmas Dec 1-25, New Year Dec 26-Jan 1, Thanksgiving week (Monday to Saturday around the 4th Thursday), and Valentine's Day, Easter, Mother's Day, Memorial Day, Father's Day, the Fourth of July, Labor Day and Halloween on the day itself. The rules are in `web/src/season.js`, and a test keeps them in step with `server/src/holidays.js`. A holiday beats game-day colors, though today's game keeps its logo and tag.

## Who can change the lists and calendars (read this before the frame goes on the network)

The dashboard has no login, by design. It is meant for an isolated segment of the home network, such as the frame's own guest network. **Any device that can reach the server can add, rename, check off and delete items in the shared Todoist lists, and, once calendar edits are signed in, add, change and delete events on the people's Google calendars. A delete can't be undone from the dashboard.**

What is in place:

- Writes must send the `x-dashboard: 1` header and a JSON body, so other web pages can't forge them.
- Requests addressed to unknown host names are refused (`ALLOWED_HOSTS`).
- Each client gets at most `WRITE_LIMIT` changes a minute. The frame counts as one client. The limit is per IP address, so run the server without a reverse proxy. Behind a proxy every device shares one budget, and an IPv6 client can rotate through its /64 to get a fresh one.
- Calendar, Google and Todoist secrets never appear in responses, logs or error messages.

What is not in place: authentication. Keep the frame and the server off any network that guests use.

## Deploy and operations

Install, health checks, backups, restore and secret rotation for the Mac mini (Ubuntu Server 26.04) are covered in [deploy/OPERATIONS.md](deploy/OPERATIONS.md), [deploy/PREFLIGHT.md](deploy/PREFLIGHT.md) and [deploy/CHECKLIST.md](deploy/CHECKLIST.md).

## Development

**Demo flags** (query string): `?view=home|day|night|month|forecast|list|keyboard`, `?list=groceries|todos`, `?theme=light|dark`, `?game=<gameDay id>`, `?season=christmas|newyear|thanksgiving|valentines|easter|mothers|memorial|fathers|july4|labor|halloween`, `?now=2026-10-21T21:42:00-05:00`, `?sheet=event|dinner|edit`, `?layout=grouped|columns|agenda`, `?display=<profile>` (default `fridge`), `?text=Oat` (keyboard), `?idle=3` (shortens the 60 s auto-return). Using `?view=` without `?idle=` turns the auto-return off. The page also reloads itself once a day while idle, between 03:00 and 06:00.

**Tests:** CI runs `npm test` and checks that `.nvmrc` matches the installer's pinned Node version. The calendar adapter tests run a second time under `TZ=Asia/Tokyo` to show they don't depend on the server's time zone.

**Workflow:** one task per branch and pull request, small commits that each pass `npm test`, the PR template filled in, CI green, and an independent review before merge. Never push straight to `main`. Mock new or changed screens on the design canvas first (see `design/README.md`).

## Credits

Weather pictures: [Weather Icons](https://github.com/erikflowers/weather-icons) by Erik Flowers (SIL OFL 1.1). Holiday and anniversary pictures: [Noto Emoji](https://github.com/googlefonts/noto-emoji) by Google (Apache 2.0). Font: DM Sans. All licenses are in `web/public/THIRD-PARTY.txt`, served at `/THIRD-PARTY.txt`. `web/src/weather-icons.js` and `web/src/season-icons.js` are generated; the steps are in `tools/weather-icons/` and `tools/season-icons/`, and `GLYPH` in `web/src/icons.js` maps icon names to glyphs.
