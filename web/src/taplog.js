// Temporary (2027-01): the owner's taps are sometimes missed on the frame. A touch that gets no click, or a click that hits no button,
// is sent to the server log. Positions and class names only, never event or list text. Delete this file once the cause is known.
const WAIT_MS = 700, MAX = 100; // the server also stops at 5 a minute

export function tapLog(doc, view, send) {
  let cur = null, sent = 0;
  const report = (t, what) => {
    if (cur === t) cur = null;
    if (t.keys || sent >= MAX) return; // the keyboard types on touch-down and redraws: no click is normal there
    sent++;
    send(`tap ${what}: ${t.on} at ${t.x},${t.y} moved ${t.moved}px held ${t.held}ms fingers ${t.fingers}${t.gone ? ' redrawn' : ''}`);
  };
  doc.addEventListener('touchstart', (e) => {
    const p = e.changedTouches[0], el = e.target, b = el.closest('button'), at = Date.now();
    const t = cur = { id: p.identifier, x: Math.round(p.clientX), y: Math.round(p.clientY), moved: 0, held: 0, fingers: e.touches.length, keys: view() === 'keyboard', button: !!b, on: String((b || el).getAttribute('class') || (b || el).tagName).slice(0, 40) };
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
  doc.addEventListener('click', () => {
    const t = cur;
    if (!t || !t.timer) return; // not from a touch
    clearTimeout(t.timer); cur = null;
    if (!t.button) report(t, 'on nothing');
  }, true);
}
