// The page runs for weeks. Once a day, in the small hours, when nobody is using the screen, it starts afresh: frees memory the browser
// hasn't, re-reads the display profile (theme, game days, quick-add) and picks up a newer version of the page.
// Pure so it can be tested. upMs: how long this page has been running; the 6 h floor means a reload at 3:05 can't repeat at 3:06.
export function shouldReload({ upMs, hour, idleMs, idleLimitMs, sheetOpen, touching }) {
  return upMs >= 6 * 3600e3 && hour === 3 && idleMs >= idleLimitMs && !sheetOpen && !touching;
}
