import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tapLog } from '../src/taplog.js';

test('tapLog: reports a touch with no click, a cancelled one and a click on no button; a good tap and the keyboard are silent', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const target = () => { const on = {}; return Object.assign(on, { addEventListener: (k, f) => { on[k] = f; }, removeEventListener: (k) => { delete on[k]; } }); };
  const doc = target(), sent = [];
  let view = 'home';
  tapLog(doc, () => view, (m) => sent.push(m));
  const touch = (button, end = 'touchend', click = false, { cls = button ? 'btn hd' : 'evs', x = 13, connected = true } = {}) => {
    const el = Object.assign(target(), { isConnected: connected, tagName: 'DIV', getAttribute: () => cls });
    el.closest = () => (button ? el : null);
    const p = { identifier: 1, clientX: 10, clientY: 20 };
    doc.touchstart({ target: el, changedTouches: [p], touches: [p] });
    el[end]({ type: end, changedTouches: [{ ...p, clientX: x, clientY: 24 }] });
    if (click) doc.click({ target: el });
    t.mock.timers.tick(1000);
  };
  touch(true, 'touchend', true);
  assert.deepEqual(sent, []);
  touch(true);
  touch(true, 'touchcancel');
  touch(false, 'touchend', true);
  assert.deepEqual(sent, [
    'tap no click [home]: btn hd at 10,20 moved 5px held 0ms fingers 1',
    'tap cancelled [home]: btn hd at 10,20 moved 5px held 0ms fingers 1',
    'tap on nothing [home]: evs at 10,20 moved 5px held 0ms fingers 1',
  ]);
  touch(false, 'touchend', true, { cls: 'scrim swap' });
  touch(true, 'touchend', false, { x: 200 }); // a swipe
  view = 'night';
  touch(false, 'touchend', true);
  view = 'keyboard';
  touch(true);
  assert.equal(sent.length, 3);
  view = 'home';
  touch(true, 'touchend', false, { connected: false });
  assert.match(sent[3], /redrawn$/);
});
