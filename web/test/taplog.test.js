import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tapLog } from '../src/taplog.js';

test('tapLog: reports a touch with no click, a cancelled one and a click on no button; a good tap and the keyboard are silent', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const target = () => { const on = {}; return Object.assign(on, { addEventListener: (k, f) => { on[k] = f; }, removeEventListener: (k) => { delete on[k]; } }); };
  const doc = target(), sent = [];
  let view = 'home';
  tapLog(doc, () => view, (m) => sent.push(m));
  const touch = (button, end = 'touchend', click = false) => {
    const el = Object.assign(target(), { isConnected: true, tagName: 'DIV', getAttribute: () => (button ? 'btn hd' : 'evs') });
    el.closest = () => (button ? el : null);
    const p = { identifier: 1, clientX: 10, clientY: 20 };
    doc.touchstart({ target: el, changedTouches: [p], touches: [p] });
    el[end]({ type: end, changedTouches: [{ ...p, clientX: 13, clientY: 24 }] });
    if (click) doc.click();
    t.mock.timers.tick(1000);
  };
  touch(true, 'touchend', true);
  assert.deepEqual(sent, []);
  touch(true);
  touch(true, 'touchcancel');
  touch(false, 'touchend', true);
  assert.deepEqual(sent, [
    'tap no click: btn hd at 10,20 moved 5px held 0ms fingers 1',
    'tap cancelled: btn hd at 10,20 moved 5px held 0ms fingers 1',
    'tap on nothing: evs at 10,20 moved 5px held 0ms fingers 1',
  ]);
  view = 'keyboard';
  touch(true);
  assert.equal(sent.length, 3);
});
