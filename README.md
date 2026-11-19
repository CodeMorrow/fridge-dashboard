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
