# Fridge Dashboard

Touchscreen family dashboard for a 15.6" Android photo frame, served by a small home server. See PLAN.md.

## Run

```
npm install
npm run dev     # server on :8080 (node --watch) + Vite on :5173, /api proxied
npm test        # server tests
npm run build && npm start   # production-style: server serves web/dist
```

Requires Node 24+. Secrets go in `server/.env` (copy `server/.env.example`); never commit it.
Phase 0 serves mock data from `server/mock/state.json`.

## Demo flags (query string)

`?view=home|night|month|forecast|list|keyboard`, `?list=groceries|todos`, `?theme=light|dark`, `?game=husker|packer`, `?now=2026-10-21T21:42:00-05:00`, `?sheet=event|day|edit`, `?text=Oat` (keyboard). The mock server pins "now" to the sample week (Wed Oct 21 2026, 7:42 AM); set `MOCK_NOW=real` for the live clock. With `?view=` the idle auto-return is off.

The page lays out on a 1280-wide stage and scales to the screen, so 1280x720, 1920x1080 and other 16:9 sizes look the same.

## Real data (Phase 2)

Set in `server/.env` (see `.env.example`): `WEATHER=live` for Open-Meteo, `ICAL_URLS=Name=url,...` for Google Calendar. Without them the server serves the sample week. With either one set, the real clock is used. `GET /api/health` reports each source as `ok`, `stale`, `down` or `mock`.

## Todoist (Phase 3)

1. Create a Todoist account (free plan is enough), make projects "Groceries" and "To-dos", share both with Mary.
2. Put the API token in `server/.env` as `TODOIST_TOKEN` (Settings > Integrations > Developer).
3. `npm run todoist:projects` lists your projects with their IDs; copy the two into `TODOIST_GROCERIES_ID` and `TODOIST_TODOS_ID`.
4. Restart the server. `GET /api/health` shows `lists: ok`. Without these three settings the page uses sample lists.

The page shows open tasks plus today's completed ones (struck through, tappable to undo), so a check-off on a phone shows up on the fridge within about 30 seconds. Writes from the fridge appear in the Todoist apps right away.

## Sections and layouts

Todoist sections show as stores on the Groceries screen. The layout follows the Todoist project's own layout (list -> grouped under headers, board -> side-by-side columns, calendar -> grouped by due date); sub-tasks sit under their parent. Force one per list in `server/displays.json`: `"listLayout": { "groceries": "columns" }` (`grouped`, `columns`, `agenda`, or `auto`). Items added from the fridge go to the store chosen on the screen; the pencil moves an item to another store.
