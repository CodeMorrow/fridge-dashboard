// Temporary (2027-01): the owner's taps are sometimes missed on the frame. A touch that gets no click, or a click that hits no button,
// is sent to the server log. Positions and class names only, never event or list text. Once the cause is known, delete this file, its test and its two lines in main.js.
const WAIT_MS = 700, SWIPE_PX = 60, MAX = 100; // the server also stops at 5 a minute

export function tapLog(doc, view, send) {
  let cur = null, sent = 0;
  const report = (t, what) => {
    if (cur === t) cur = null;
    if (t.view === 'keyboard' || t.moved > SWIPE_PX || sent >= MAX) return; // the keyboard types on touch-down and redraws, and a swipe scrolls: no click is normal
    sent++;
    send(`tap ${what} [${t.view}]: ${t.on} at ${t.x},${t.y} moved ${t.moved}px held ${t.held}ms fingers ${t.fingers}${t.gone ? ' redrawn' : ''}`);
  };
  doc.addEventListener('touchstart', (e) => {
    const p = e.changedTouches[0], el = e.target, b = el.closest('button'), at = Date.now();
    const t = cur = { id: p.identifier, x: Math.round(p.clientX), y: Math.round(p.clientY), moved: 0, held: 0, fingers: e.touches.length, view: view(), on: String((b || el).getAttribute('class') || (b || el).tagName).slice(0, 40) };
    const end = (ev) => { // on the element itself: after a redraw its touchend never reaches the document
      const q = [].find.call(ev.changedTouches, (c) => c.identifier === t.id);
      if (!q) return;
      el.removeEventListener('touchend', end); el.removeEventListener('touchcancel', end);
      t.moved = Math.round(Math.hypot(q.clientX - p.clientX, q.clientY - p.clientY)); t.held = Date.now() - at; t.gone = !el.isConnected;
      if (ev.type === 'touchcancel') return report(t, 'cancelled');
      t.timer = setTimeout(() => report(t, 'no click'), WAIT_MS);
    };
    el.addEventListener('touchend', end); el.addEventListener('touchcancel', end);
  }, true);
  doc.addEventListener('click', (e) => {
    const t = cur;
    if (!t || !t.timer) return; // not from a touch
    clearTimeout(t.timer); cur = null;
    // waking the night screen and closing a sheet by its backdrop are taps on no button that work
    if (t.view !== 'night' && !e.target.closest('button') && !/\bscrim\b/.test(e.target.getAttribute('class'))) report(t, 'on nothing');
  }, true);
}
