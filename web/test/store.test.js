import { toasts } from './dom-stub.js';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { S, addItem, setChecked, rename, remove, refresh, subscribe } from '../src/store.js';

// A small fake of the dashboard server, with delays and failures we control.
let db, log, fail, failOnce, delay, stateDelay, repeating, n;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
beforeEach(() => {
  db = [{ id: 'a', content: 'Milk', checked: false, sectionId: null }, { id: 'b', content: 'Eggs', checked: false, sectionId: null }];
  log = []; fail = null; failOnce = null; delay = {}; stateDelay = 0; repeating = false; n = 0;
  S.st = { lists: { groceries: { items: JSON.parse(JSON.stringify(db)) } } };
  toasts.length = 0;
});
globalThis.fetch = async (url, init = {}) => {
  const method = init.method || 'GET';
  const path = new URL(url, 'http://x').pathname;
  const key = method + ' ' + path.replace(/\/[ab]\//, '/ID/').replace(/\/tmp\d+/, '/TMP');
  const ok = (body, status = 200) => new Response(JSON.stringify(body), { status });
  if (method === 'GET') {
    const snapshot = JSON.stringify({ lists: { groceries: { items: db } } });
    if (stateDelay) await sleep(stateDelay);
    return new Response(snapshot);
  }
  await sleep(delay[method + ' ' + path.split('/').pop()] || delay[method] || 5);
  log.push(method + ' ' + path.replace('/api/lists/groceries/items', ''));
  if (failOnce === method) { failOnce = null; return ok({ error: 'nope' }, 500); }
  if (fail && (fail === method || fail === key)) return ok({ error: 'nope' }, 500);
  if (method === 'POST' && path.endsWith('/items')) { const it = { id: 'real' + ++n, content: JSON.parse(init.body).content, checked: false, sectionId: JSON.parse(init.body).sectionId || null }; db.push(it); return ok(it, 201); }
  const id = path.split('/')[5];
  const it = db.find((x) => x.id === id);
  if (method === 'POST' && /\/(check|uncheck)$/.test(path)) { const c = path.endsWith('/check'); if (repeating && c) return ok({ id, checked: false, due: '2026-10-28' }); it.checked = c; return ok({ id, checked: c }); }
  if (method === 'PATCH') { Object.assign(it, JSON.parse(init.body)); return ok(it); }
  if (method === 'DELETE') { db.splice(db.indexOf(it), 1); return ok({ ok: true }); }
  return ok({}, 404);
};
const items = () => S.st.lists.groceries.items;
const find = (id) => items().find((i) => i.id === id);

test('add: the row shows at once with a temporary id, then takes the real one', async () => {
  const kinds = [];
  subscribe((k) => kinds.push(k));
  const p = addItem('groceries', 'Bread', 's1');
  assert.equal(items().length, 3); // visible before the server answered
  assert.match(items()[2].id, /^tmp/);
  assert.ok(kinds.includes('local')); // redraw immediately, not after the touch-protection delay
  await p;
  assert.equal(items()[2].id, 'real1');
  assert.equal(items()[2].sectionId, 's1');
});

test('add that fails removes only its own temporary row, even if a refresh replaced the list meanwhile', async () => {
  fail = 'POST';
  const p = addItem('groceries', 'Bread');
  S.st = { lists: { groceries: { items: [{ id: 'x', content: 'Someone elses', checked: false }] } } }; // a refresh landed while the add was in flight
  await p;
  assert.deepEqual(items().map((i) => i.id), ['x']); // splice(-1) would have deleted it
  assert.ok(toasts.some((t) => /Couldn't add/.test(t)));
});

test('check then uncheck in quick succession: writes run in order and the screen ends unchecked', async () => {
  delay['POST check'] = 60; // the first write is slow; the second must still wait for it
  const p1 = setChecked('groceries', 'a', true);
  assert.equal(find('a').checked, true);
  const p2 = setChecked('groceries', 'a', false);
  assert.equal(find('a').checked, false);
  await Promise.all([p1, p2]);
  assert.deepEqual(log.filter((l) => /check/.test(l)), ['POST /a/check', 'POST /a/uncheck']);
  assert.equal(find('a').checked, false);
  assert.equal(db.find((x) => x.id === 'a').checked, false);
});

test('a refresh that started before a write cannot overwrite it', async () => {
  stateDelay = 40; // the GET will return the pre-write snapshot after the tap
  const r = refresh();
  const w = setChecked('groceries', 'a', true);
  await r;
  assert.equal(find('a').checked, true); // the old snapshot was dropped
  await w;
  await sleep(1000); // the follow-up refresh after the write brings the server's truth
  assert.equal(find('a').checked, true);
});

test('a failed save rolls the change back and says so', async () => {
  fail = 'POST /api/lists/groceries/items/ID/check';
  await setChecked('groceries', 'a', true);
  assert.equal(find('a').checked, false);
  assert.ok(toasts.some((t) => /Couldn't save/.test(t)));
});

test('an older edit that fails must not undo a newer edit that succeeds', async () => {
  failOnce = 'PATCH'; // only the first save fails
  const p = rename('groceries', 'b', 'Free-range eggs');
  const q = rename('groceries', 'b', 'Large eggs');
  await Promise.all([p, q]);
  assert.equal(find('b').content, 'Large eggs');
  assert.equal(db.find((x) => x.id === 'b').content, 'Large eggs');
});

test('when every save fails, the screen is resynced to what the server really has', async () => {
  fail = 'PATCH';
  await Promise.all([rename('groceries', 'b', 'One'), rename('groceries', 'b', 'Two')]);
  await sleep(1100); // the refresh scheduled after the writes settled
  assert.equal(find('b').content, 'Eggs');
});

test('checking a repeating task: it stays on the list with its next date and the user is told', async () => {
  repeating = true;
  await setChecked('groceries', 'a', true);
  assert.equal(find('a').checked, false);
  assert.equal(find('a').due, '2026-10-28');
  assert.ok(toasts.some((t) => /repeats/.test(t)));
});

test('remove: a failed delete puts the row back where it was; deleting a row whose add failed sends nothing', async () => {
  fail = 'DELETE';
  await remove('groceries', 'a');
  assert.deepEqual(items().map((i) => i.id), ['a', 'b']); // restored in place
  assert.ok(toasts.some((t) => /Couldn't delete/.test(t)));
  fail = 'POST';
  const p = addItem('groceries', 'Doomed');
  const tmp = items().find((i) => /^tmp/.test(i.id)).id;
  const q = remove('groceries', tmp);
  await Promise.all([p, q]);
  assert.ok(!log.some((l) => l.startsWith('DELETE') && l.includes('tmp')));
  assert.deepEqual(items().map((i) => i.id), ['a', 'b']);
});

test('subscribers hear background refreshes as "bg" and a throwing subscriber does not break the store', async () => {
  const kinds = [];
  subscribe((k) => { kinds.push(k); });
  subscribe(() => { throw new Error('a view blew up'); });
  await refresh();
  assert.ok(kinds.includes('bg'));
  assert.equal(S.offline, false);
});
