# Fridge Dashboard

Touchscreen family dashboard for a 10.1" Android photo frame, served by a small home server. See PLAN.md.

## Run

```
npm install
npm run dev     # server on :8080 (node --watch) + Vite on :5173, /api proxied
npm test        # server tests
npm run build && npm start   # production-style: server serves web/dist
```

Requires Node 24+. Secrets go in `server/.env` (copy `server/.env.example`); never commit it.
Phase 0 serves mock data from `server/mock/state.json`.
