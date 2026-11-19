// The page runs for weeks. Once a day, in the small hours, when nobody is using the screen, it starts afresh: frees memory the browser
// hasn't, re-reads the display profile (theme, game days, quick-add) and picks up a newer version of the page.
// Pure so it can be tested. upMs: how long this page has been running; the 6 h floor means a reload at 3:05 can't repeat at 3:06.
// offline: a reload while the server is down lands on Chrome's error page, where none of our code runs, so the frame stays blank;
// the caller also checks /api/health just before reloading and retries next tick if it doesn't answer.
export function shouldReload({ upMs, hour, idleMs, idleLimitMs, sheetOpen, touching, offline }) {
  return upMs >= 6 * 3600e3 && hour === 3 && idleMs >= idleLimitMs && !sheetOpen && !touching && !offline;
}
