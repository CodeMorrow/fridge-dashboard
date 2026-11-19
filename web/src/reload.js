// The page runs for weeks. Once a day, in the small hours, when nobody is using the screen, it starts afresh: frees memory the browser
// hasn't, re-reads the display profile (theme, game days, quick-add) and picks up a newer version of the page.
// Pure so it can be tested. upMs: how long this page has been running; the 6 h floor means a reload at 3:05 can't repeat at 3:06.
// offline: a reload while the server is down lands on Chrome's error page, where none of our code runs, so the frame stays blank;
// the caller also checks /api/health just before reloading and, if it does not answer, retries after healthRetryMs.
export function shouldReload({ upMs, hour, idleMs, idleLimitMs, sheetOpen, touching, offline }) {
  return upMs >= 6 * 3600e3 && hour === 3 && idleMs >= idleLimitMs && !sheetOpen && !touching && !offline;
}

// After a failed /api/health check, wait before asking again: 1 min, then 2, 4, 8, then every 10. Retrying every tick would pile up
// stalled connections if the server accepts but never answers (the browser only has a handful per host).
export const healthRetryMs = (fails) => Math.min(60e3 * Math.pow(2, fails - 1), 600e3);
