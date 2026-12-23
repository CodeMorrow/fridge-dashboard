// The page runs for weeks. Once a day, in the small hours, when nobody is using the screen, it starts afresh: frees memory the browser
// hasn't, re-reads the display profile (theme, game days, quick-add) and picks up a newer version of the page.
// Pure so it can be tested. upMs: how long this page has been running; the 6 h floor means a reload at 3:05 can't repeat at 3:06.
// offline: a reload while the server is down lands on Chrome's error page, where none of our code runs, so the frame stays blank;
// the caller also checks /api/health just before reloading and, if it does not answer, retries after healthRetryMs.
// nav and store are the page's own N and S objects, passed whole so the test covers what the page reads from them.
// A night missed (mini restarting, frame offline, someone up at 3) retries at 4 and 5; a page still up after 30 h reloads at its next idle moment.
export function shouldReload({ upMs, hour, idleMs, baseIdleMs, nav, store }) {
  return upMs >= 6 * 3600e3 && ((hour >= 3 && hour < 6) || upMs >= 30 * 3600e3) && idleMs >= idleLimitMs(nav.view, baseIdleMs) && !nav.sheetEl && !nav.touching && !store.offline;
}
// Typing a grocery takes seconds; someone who typed "Mil" and went to answer the door should not lose it after one minute.
export const idleLimitMs = (view, baseMs) => (view === 'keyboard' ? 3 : 1) * baseMs;

// After a failed /api/health check, wait before asking again: 1 min, then 2, 4, 8, then every 10. Retrying every tick would pile up
// stalled connections if the server accepts but never answers (the browser only has a handful per host).
export const healthRetryMs = (fails) => Math.min(60e3 * Math.pow(2, fails - 1), 600e3);

// The error screens reload only once the server answers, asking every `ms`: a reload while it is down lands on the browser's error page.
export const reloadWhenUp = (ping, reload, ms) => setTimeout(() => ping().then(reload, () => reloadWhenUp(ping, reload, ms)), ms);
