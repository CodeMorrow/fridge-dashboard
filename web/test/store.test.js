import { toasts, toastEls } from './dom-stub.js';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { resetToasts } from '../src/util.js';
import { FETCH_MS } from '../../server/src/http-util.js';
import { S, setState, init, setDinner, calendar, addItem, setChecked, checkOff, rename, remove, refresh, subscribe, now, setDue, find as resolve, findOrGone } from '../src/store.js';

// A small fake of the dashboard server, with delays and failures we control.
let db, log, extra, fail, failOnce, delay, stateDelay, repeating, n, stateNow, stateUpdatedAt, hang, releaseHang, stateGets, completedDueNull, code;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
beforeEach(() => {
  db = [{ id: 'a', content: 'Milk', checked: false, sectionId: null }, { id: 'b', content: 'Eggs', checked: false, sectionId: null }];
  log = []; extra = {}; fail = null; failOnce = null; stateNow = null; stateUpdatedAt = null; hang = false; stateGets = 0; completedDueNull = false; delay = {}; stateDelay = 0; repeating = false; n = 0; code = 500;
  setState({ lists: { groceries: { items: JSON.parse(JSON.stringify(db)) } } });
  toasts.length = 0; resetToasts();
});
globalThis.fetch = async (url, init = {}) => {
  const method = init.method || 'GET';
  const path = new URL(url, 'http://x').pathname;
  const key = method + ' ' + path.replace(/\/[ab]\//, '/ID/').replace(/\/tmp\d+/, '/TMP');
  const ok = (body, status = 200) => new Response(JSON.stringify(body), { status });
  if (method === 'GET') {
    if (path === '/api/display/fridge') return new Response('{}');
    const snapshot = JSON.stringify({ now: stateNow || new Date().toISOString(), updatedAt: stateUpdatedAt || undefined, lists: { groceries: { items: db } }, ...extra });
    if (path === '/api/state') stateGets++;
    if (hang) await new Promise((r) => { releaseHang = r; }); // holds the answer until the test lets go
    if (stateDelay) await sleep(stateDelay);
    log.push('GET ' + path);
    return new Response(snapshot);
  }
  await sleep(delay[method + ' ' + path.split('/').pop()] || delay[method] || 5);
  log.push(method + ' ' + path.replace('/api/lists/groceries/items', ''));
  if (failOnce === method) { failOnce = null; return ok({ error: 'nope' }, 500); }
  if (fail && (fail === method || fail === key)) return ok({ error: 'nope' }, code);
  if (method === 'POST' && path.endsWith('/items')) { const it = { id: 'real' + ++n, content: JSON.parse(init.body).content, checked: false, sectionId: JSON.parse(init.body).sectionId || null }; db.push(it); return ok(it, 201); }
  const id = path.split('/')[5];
  const it = db.find((x) => x.id === id);
  if (method === 'POST' && /\/(check|uncheck)$/.test(path)) { const c = path.endsWith('/check'); if (repeating && c) return ok({ id, checked: false, due: '2026-10-28' }); it.checked = c; return ok(completedDueNull && c ? { id, checked: true, due: null } : { id, checked: c }); }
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
  assert.equal(kinds[kinds.length - 1], 'bg'); // the reply can land under a finger: that redraw waits for it
});

test('a failed add takes its row off the screen at once, with the toast', async () => {
  const kinds = [];
  fail = 'POST';
  const p = addItem('groceries', 'Bread', null);
  subscribe((k) => kinds.push(k + items().length)); // from here on: only what the reply causes
  await p;
  assert.equal(kinds[0], 'local2');
  assert.match(toasts[0], /^Couldn't add Bread/);
});

test("a read outlasts the server's own wait for a slow source, or the page says Offline while the server is about to answer", async () => {
  await refresh();
  assert.ok(XMLHttpRequest.last.timeout >= FETCH_MS + 3000, 'timeout ' + XMLHttpRequest.last.timeout);
});

test('over the server\'s limit of changes a minute: one message says why, and its Try again resends every refused change', async () => {
  fail = 'POST'; code = 429;
  await Promise.all([setChecked('groceries', 'a', true), setChecked('groceries', 'b', true), addItem('groceries', 'Bread', null)]);
  assert.deepEqual(toasts, ['Too many changes in a minute. Wait a little, then try againTry again']);
  assert.deepEqual([find('a').checked, find('b').checked, items().length], [false, false, 2]);
  fail = null; log.length = 0;
  toastEls[toastEls.length - 1].kids[1].on.click();
  await sleep(60);
  assert.deepEqual(log.filter((x) => x.startsWith('POST')).sort(), ['POST ', 'POST /a/check', 'POST /b/check']);
  assert.deepEqual([find('a').checked, find('b').checked, items().length], [true, true, 3]);
});

test('refused twice, then Try again: only the newest change to an item is resent', async () => {
  fail = 'P'; code = 429; // every POST and PATCH
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => ((init.method || 'GET') !== 'GET' && fail ? new Response('{"error":"x"}', { status: 429 }) : orig(url, init));
  try {
    await Promise.all([rename('groceries', 'b', 'B1'), rename('groceries', 'b', 'B2'), setChecked('groceries', 'a', true), setChecked('groceries', 'a', false)]);
    fail = null; log.length = 0;
    toastEls[toastEls.length - 1].kids[1].on.click();
    await sleep(60);
    assert.equal(db.find((x) => x.id === 'b').content, 'B2');
    assert.equal(find('b').content, 'B2');
    assert.ok(!log.includes('POST /a/check'), log.join());
    assert.equal(find('a').checked, false);
  } finally { globalThis.fetch = orig; }
});

test('dinner changed twice, both refused: the old one comes back, and Try again sends the newer', async () => {
  const orig = globalThis.fetch, sent = [];
  let no = true;
  globalThis.fetch = async (url, init = {}) => (init.method === 'PUT' ? (no || sent.push(JSON.parse(init.body).name), new Response(no ? '{"error":"x"}' : '{}', { status: no ? 429 : 200 })) : orig(url, init));
  try {
    S.st.dinner = { week: { '2026-10-22': 'Soup' }, recent: [] };
    await Promise.all([setDinner('2026-10-22', 'Tacos'), setDinner('2026-10-22', 'Pizza')]);
    assert.equal(S.st.dinner.week['2026-10-22'], 'Soup');
    no = false;
    toastEls[toastEls.length - 1].kids[1].on.click();
    await sleep(30);
    assert.deepEqual(sent, ['Pizza']);
    assert.equal(S.st.dinner.week['2026-10-22'], 'Pizza');
  } finally { globalThis.fetch = orig; }
});

test('the limit message stays one message when another failure shows in between', async () => {
  fail = 'POST'; code = 429;
  await setChecked('groceries', 'a', true);
  code = 503;
  await addItem('groceries', 'Jam', null);
  code = 429;
  await setChecked('groceries', 'b', true);
  assert.equal(toasts.filter((t) => /Too many/.test(t)).length, 1);
});

test('a refused delete is not resent over a newer rename; a refused rename then a refused delete ends deleted; Undo keeps a waiting rename', async () => {
  const orig = globalThis.fetch, sent = [];
  let no = true;
  globalThis.fetch = async (url, init = {}) => {
    const m = init.method || 'GET';
    if (m !== 'GET' && no) return new Response('{"error":"x"}', { status: 429 });
    if (m !== 'GET') sent.push(m + ' ' + new URL(url, 'http://x').pathname.slice(-2));
    return orig(url, init);
  };
  const limit = () => toastEls.filter((e) => /Too many/.test(e.textContent)).pop();
  const again = async () => { no = false; sent.length = 0; limit().kids[1].on.click(); await sleep(60); no = true; };
  try {
    await remove('groceries', 'a', 0);
    no = false; await rename('groceries', 'a', 'Oat milk');
    await again();
    assert.deepEqual(sent, []);
    assert.equal(find('a').content, 'Oat milk');
    await rename('groceries', 'b', 'B1');
    const del = remove('groceries', 'b');
    toastEls[toastEls.length - 1].kids[1].on.click(); // Undo
    await del; await again();
    assert.deepEqual(sent, ['PATCH /b']);
    await rename('groceries', 'b', 'B2');
    await remove('groceries', 'b', 0);
    await again();
    assert.deepEqual(sent, ['DELETE /b']);
    assert.equal(find('b'), undefined);
  } finally { globalThis.fetch = orig; }
});

test('the limit message stays for a full minute after the latest refusal', async () => {
  const real = globalThis.setTimeout, times = [];
  globalThis.setTimeout = (f, ms, ...a) => { times.push(ms); return real(f, ms, ...a); };
  try {
    fail = 'POST'; code = 429;
    await setChecked('groceries', 'a', true);
    await setChecked('groceries', 'b', true);
  } finally { globalThis.setTimeout = real; }
  assert.equal(times.filter((ms) => ms === 60000).length, 2);
  assert.ok(!times.includes(8000), times.join());
});

test('add with a due date: the date goes out after the add, on the real id; Try again after a failed add sends both', async () => {
  await addItem('groceries', 'Bread', null, '2026-10-30');
  await sleep(50);
  assert.deepEqual(log, ['POST ', 'PATCH /real1']);
  assert.equal(find('real1').due, '2026-10-30');
  assert.equal(db.find((x) => x.id === 'real1').due, '2026-10-30');
  log.length = 0; fail = 'POST'; code = 503; // busy: the add surely didn't land, so it offers Try again
  await addItem('groceries', 'Jam', null, '2026-11-02');
  await sleep(50);
  assert.deepEqual(log, ['POST ']); // a failed add sends no date
  fail = null;
  toastEls[toastEls.length - 1].kids[1].on.click();
  await sleep(80);
  assert.deepEqual(log, ['POST ', 'POST ', 'PATCH /real2']);
  assert.equal(db.find((x) => x.id === 'real2').due, '2026-11-02');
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

test('Try again: one toast for the edits of one Save; its button sends them all again', async () => {
  fail = 'PATCH';
  await Promise.all([rename('groceries', 'a', 'Oat milk'), setDue('groceries', 'a', '2026-10-30')]);
  assert.equal(find('a').content, 'Milk');
  assert.deepEqual(toasts, ["Couldn't save that changeTry again"]); // not two toasts on top of each other
  fail = null;
  toastEls[toastEls.length - 1].kids[1].on.click();
  await sleep(50);
  assert.equal(find('a').content, 'Oat milk');
  assert.equal(find('a').due, '2026-10-30');
  assert.equal(db[0].content, 'Oat milk');
});

test('Try again: a failed delete sends again at once, with no second Undo wait', async () => {
  fail = 'DELETE';
  await remove('groceries', 'a', 0);
  assert.ok(find('a'));
  fail = null;
  toastEls[toastEls.length - 1].kids[1].on.click();
  await sleep(50);
  assert.ok(!find('a'));
  assert.ok(!db.some((x) => x.id === 'a'));
});

test('Try again after a newer edit saved sends nothing: the old value never comes back', async () => {
  fail = 'PATCH';
  await rename('groceries', 'a', 'Oat milk');
  fail = null;
  await rename('groceries', 'a', 'Soy milk');
  toastEls[toastEls.length - 1].kids[1].on.click();
  await sleep(50);
  assert.equal(find('a').content, 'Soy milk');
  assert.equal(db[0].content, 'Soy milk');
});

test('a refusal (4xx) gets no Try again: the same request would be refused again', async () => {
  fail = 'PATCH'; code = 400;
  await rename('groceries', 'a', 'Oat milk');
  assert.deepEqual(toasts, ["Couldn't save that change"]);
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
  await remove('groceries', 'a', 0);
  assert.deepEqual(items().map((i) => i.id), ['a', 'b']); // restored in place
  assert.ok(toasts.some((t) => /Couldn't delete/.test(t)));
  fail = 'POST';
  const p = addItem('groceries', 'Doomed');
  const tmp = items().find((i) => /^tmp/.test(i.id)).id;
  const q = remove('groceries', tmp, 0);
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

test('failed saves are undone to what the server has: check then uncheck, both failing, leaves the screen unchecked', async () => {
  fail = 'POST';
  await Promise.all([setChecked('groceries', 'a', true), setChecked('groceries', 'a', false)]);
  assert.equal(find('a').checked, false); // the server never changed; the screen must not claim otherwise
  assert.equal(db.find((x) => x.id === 'a').checked, false);
});

test('an edit the server accepted becomes the new truth for later rollbacks', async () => {
  await rename('groceries', 'b', 'Large eggs'); // saved
  fail = 'PATCH';
  await rename('groceries', 'b', 'Free-range eggs'); // fails: back to the saved name, not the original
  assert.equal(find('b').content, 'Large eggs');
});

test('only one refresh is outstanding at a time: a slow or hung one is not joined by more', async () => {
  hang = true;
  const first = refresh();
  await sleep(10);
  await refresh(); // ignored: the first has not answered (in the browser it ends at its 15 s timeout, which also closes the connection)
  await refresh();
  assert.equal(stateGets, 1);
  hang = false;
  releaseHang();
  await first;
  await refresh(); // and once it has finished, refreshing works again
  assert.equal(stateGets, 2);
});

test('a request the browser aborts on its own still settles, so refreshing is not stuck', async () => {
  hang = true;
  const first = refresh();
  await sleep(10);
  XMLHttpRequest.last.abort(); // not our timeout: the browser dropped it (navigation, network change)
  await first; // would never settle without onabort
  assert.equal(S.offline, true);
  hang = false;
  releaseHang();
  await refresh();
  assert.equal(stateGets, 2);
  assert.equal(S.offline, false);
});

test('the clock follows the server again after a refresh, unless the server pins "now" or ?now= forces it', async () => {
  await init('fridge');
  const base = Date.now();
  stateNow = new Date(base + 5 * 60_000).toISOString(); // the frame's clock was 5 minutes slow and got corrected on the server's side
  await refresh();
  assert.ok(Math.abs(now().getTime() - (base + 5 * 60_000)) < 2000);
  // a pinned "now" (sample data) returns the same string every time: the local clock keeps ticking
  stateNow = '2026-10-21T12:42:00.000Z';
  await refresh();
  const anchored = now().getTime();
  await sleep(50);
  stateNow = '2026-10-21T12:42:00.000Z';
  await refresh();
  assert.ok(now().getTime() >= anchored + 40); // not reset back to 12:42:00
  // ?now= wins over everything
  await init('fridge', '2026-10-21T21:42:00-05:00');
  stateNow = new Date().toISOString();
  await refresh();
  assert.ok(Math.abs(now().getTime() - Date.parse('2026-10-21T21:42:00-05:00')) < 5000);
});

test('a write that settles while a slow refresh is out still gets its re-read', async () => {
  stateDelay = 1200; // outlasts the 900 ms follow-up, which then finds a refresh already running
  const r = refresh();
  await setChecked('groceries', 'b', true);
  db.find((x) => x.id === 'a').content = 'Oat milk'; // changed on the server after the write
  await r; // the old answer is dropped: it predates the write
  await sleep(1500); // the re-read queued behind it
  assert.equal(find('a').content, 'Oat milk');
});

test('the clock anchors on when the server answered, not on a "now" taken before its slow upstream fetches', async () => {
  await init('fridge');
  stateNow = new Date(Date.now() - 8000).toISOString(); // "now" was read 8 s before the reply went out
  stateUpdatedAt = new Date().toISOString();
  await refresh();
  assert.ok(Math.abs(now().getTime() - Date.now()) < 2000); // no step back by the upstream wait
});

test('boot anchors like a refresh does, and a pinned sample time (even a new one after a restart) is used as is', async () => {
  stateNow = new Date(Date.now() - 8000).toISOString(); // live server: "now" taken before the upstream fetches
  stateUpdatedAt = new Date().toISOString();
  await init('fridge');
  assert.ok(Math.abs(now().getTime() - Date.now()) < 2000); // updatedAt, not 8 s behind
  stateNow = '2026-10-21T12:42:00.000Z'; // sample data: pinned "now", updatedAt is real time
  await init('fridge');
  assert.ok(Math.abs(now().getTime() - Date.parse(stateNow)) < 2000);
  stateNow = '2026-10-22T08:00:00.000Z'; // server restarted with another sample time
  await refresh();
  assert.ok(Math.abs(now().getTime() - Date.parse(stateNow)) < 2000); // the sample time, not real time
});

test('a repeating task the server left unchecked is what a later failed check rolls back to', async () => {
  repeating = true;
  await setChecked('groceries', 'a', true); // the server answers checked:false with the next date
  fail = 'POST';
  await setChecked('groceries', 'a', true);
  assert.equal(find('a').checked, false); // not the checked:true that was sent the first time
  assert.equal(find('a').due, '2026-10-28');
});

test('checking a dated to-do (the reply says due:null) keeps its date as the truth a later failed date change rolls back to', async () => {
  setState({ lists: { groceries: { items: [{ id: 'a', content: 'Milk', checked: false, due: '2026-11-20', sectionId: null }] } } });
  completedDueNull = true;
  await setChecked('groceries', 'a', true);
  fail = 'PATCH';
  await setDue('groceries', 'a', '2026-11-25');
  assert.equal(find('a').due, '2026-11-20'); // not null
});

test('renaming a row while its add is still out: the new name stays on screen when the add answers', async () => {
  delay['POST items'] = 40;
  const p = addItem('groceries', 'Bread');
  const tmp = items()[2];
  const q = rename('groceries', tmp.id, 'Rye bread');
  await p; // the add's reply still says "Bread"
  assert.equal(tmp.id, 'real1');
  assert.equal(tmp.content, 'Rye bread'); // no flash back to the original text
  await q;
  assert.equal(tmp.content, 'Rye bread');
});

test('remove with Undo: the row leaves at once, Undo brings it back in place and nothing is sent; a refresh in between does not undo it', async () => {
  const p = remove('groceries', 'a', 200);
  assert.deepEqual(items().map((i) => i.id), ['b']);
  assert.ok(toasts.some((t) => /Deleted .Milk.Undo/.test(t)), JSON.stringify(toasts));
  await refresh(); // held off while the Undo is on offer
  assert.deepEqual(items().map((i) => i.id), ['b']);
  toastEls[toastEls.length - 1].kids[1].on.click();
  await p;
  assert.deepEqual(items().map((i) => i.id), ['a', 'b']);
  await sleep(250);
  assert.ok(!log.some((l) => /^DELETE/.test(l)));
});

test('remove without Undo: the delete is sent when the window ends; a second delete makes the first final at once', async () => {
  const p = remove('groceries', 'a', 60);
  await sleep(20);
  assert.ok(!log.some((l) => /^DELETE/.test(l))); // still waiting
  const q = remove('groceries', 'b', 60); // the first goes now
  await p;
  assert.equal(log.filter((l) => /^DELETE/.test(l)).length, 1);
  await q;
  assert.equal(log.filter((l) => /^DELETE/.test(l)).length, 2);
  assert.deepEqual(items(), []);
});

test('a malformed state keeps the old data and does not mark the app offline', async () => {
  const real = globalThis.fetch, err = console.error;
  console.error = () => {};
  globalThis.fetch = async () => new Response(JSON.stringify({ now: new Date().toISOString(), lists: { groceries: {} } }));
  S.offline = false;
  try { await refresh(); } finally { globalThis.fetch = real; console.error = err; }
  assert.equal(S.offline, false);
  assert.equal(items().length, 2);
});

test('a payload with no lists, or an unusable now, is ignored like any malformed state; subscribers still hear it', async () => {
  const real = globalThis.fetch, err = console.error;
  console.error = () => {};
  const heard = [];
  subscribe((k) => heard.push(k));
  S.offline = true;
  try {
    for (const body of [{ now: new Date().toISOString() }, { now: 'garbage', lists: { groceries: { items: [] } } }, null]) {
      globalThis.fetch = async () => new Response(JSON.stringify(body));
      await refresh();
    }
  } finally { globalThis.fetch = real; console.error = err; }
  assert.equal(S.offline, false);
  assert.equal(items().length, 2);
  assert.equal(heard.length, 3);
});

const refreshed = () => setState({ lists: { groceries: { items: JSON.parse(JSON.stringify(db)) } } }); // what a background refresh does: fresh row objects

test('a stale temporary id still edits and deletes the new row, even after a refresh replaced the rows', async () => {
  const p = addItem('groceries', 'Bread');
  const tmpId = items()[2].id;
  await p;
  refreshed();
  await rename('groceries', tmpId, 'Rye');
  assert.equal(find('real1').content, 'Rye');
  assert.equal(db.find((x) => x.id === 'real1').content, 'Rye');
  refreshed();
  await remove('groceries', tmpId, 0);
  assert.equal(find('real1'), undefined);
  assert.equal(db.find((x) => x.id === 'real1'), undefined);
  assert.ok(!toasts.some((t) => /isn't on the list/.test(t)), JSON.stringify(toasts));
});

test('editing an item that is truly gone toasts once, with a true message, however many edits follow', async () => {
  await rename('groceries', 'nope', 'x');
  await rename('groceries', 'nope', 'y');
  assert.equal(toasts.length, 1);
  assert.match(toasts[0], /Couldn't save that change: that item isn't on the list any more/);
});

test('after a failed add, its stale id gives no second toast', async () => {
  fail = 'POST';
  const p = addItem('groceries', 'Bread');
  const tmpId = items()[2].id;
  await p;
  assert.equal(toasts.length, 1); // "Couldn't add Bread"
  await rename('groceries', tmpId, 'Rye');
  await remove('groceries', tmpId, 0);
  assert.equal(toasts.length, 1);
  assert.match(toasts[0], /Couldn't add/);
});

test('keyboard round trip: a sheet opened on a temp id re-opens with the real id and the rename lands', async () => {
  const p = addItem('groceries', 'Bread');
  const tmpId = items()[2].id; // the sheet opens on this
  await p; // the add resolves while the keyboard is up
  refreshed();
  const row = findOrGone('groceries', tmpId, 'edit that item'); // what editSheet does on return
  assert.equal(row.id, 'real1');
  refreshed();
  await rename('groceries', row.id, 'Rye'); // real id from then on
  assert.equal(db.find((x) => x.id === 'real1').content, 'Rye');
  assert.equal(toasts.length, 0);
});

test('keyboard round trip: a row that vanished meanwhile toasts once; a failed add stays silent', async () => {
  assert.equal(findOrGone('groceries', 'vanished', 'edit that item'), undefined);
  assert.equal(findOrGone('groceries', 'vanished', 'edit that item'), undefined);
  assert.equal(toasts.length, 1);
  assert.match(toasts[0], /Couldn't edit that item: that item isn't on the list any more/);
  fail = 'POST';
  const p = addItem('groceries', 'Bread');
  const tmpId = items()[2].id;
  await p;
  assert.equal(toasts.length, 2); // "Couldn't add Bread"
  assert.equal(findOrGone('groceries', tmpId, 'edit that item'), undefined);
  assert.equal(toasts.length, 2);
});

test('with no cap, the oldest and the newest links both still work after 250 adds', async () => {
  const p = addItem('groceries', 'Bread');
  const first = items()[2].id;
  await p;
  let last;
  for (let i = 0; i < 250; i++) { const q = addItem('groceries', 'x' + i); last = items()[items().length - 1].id; await q; }
  assert.equal(resolve('groceries', first).id, 'real1');
  assert.ok(resolve('groceries', last));
  assert.notEqual(resolve('groceries', last).id, last);
});

test('boot refuses a server "now" that gives no clock, and ignores an unreadable ?now=', async () => {
  await init('fridge');
  const before = S.st;
  stateNow = 'not-a-date';
  await assert.rejects(init('fridge'), /no usable now/);
  assert.equal(S.st, before); // nothing adopted
  stateNow = null;
  await init('fridge', 'garbage');
  assert.equal(S.fixedClock, false);
  assert.ok(Math.abs(now().getTime() - Date.now()) < 2000);
});

test('a section the restarted server has not loaded yet (stale, no asOf) keeps what the page already shows', async () => {
  await refresh();
  const had = S.st.lists;
  extra = { lists: { groceries: { items: [] } }, stale: { lists: true }, asOf: { lists: null } };
  await refresh();
  assert.equal(S.st.lists, had);
  assert.equal(items().length, 2);
  extra = { lists: { groceries: { items: [] } }, stale: { lists: false }, asOf: { lists: new Date().toISOString() } }; // a real, empty answer is shown
  await refresh();
  assert.equal(items().length, 0);
});

test('a list add that may have landed (a 5xx, a dropped connection) gets no Try again: a second one could be a duplicate', async () => {
  fail = 'POST'; code = 502;
  await addItem('groceries', 'Bread');
  const real = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError('connection reset'); }; // the XHR stub turns this into onerror ("network")
  try { await addItem('groceries', 'Rye'); } finally { globalThis.fetch = real; }
  assert.deepEqual(toasts, ["Couldn't add Bread", "Couldn't add Rye"]);
  fail = 'PATCH'; // an edit after a 5xx still gets one: sending it again changes nothing twice
  await rename('groceries', 'a', 'Oat milk');
  assert.equal(toasts[2], "Couldn't save that changeTry again");
  fail = 'POST'; code = 503; // the server says nothing reached Todoist: Try again is safe
  await addItem('groceries', 'Spelt');
  assert.equal(toasts[3], "Couldn't add SpeltTry again");
});

test('Undo after deleting a row whose add then failed brings back no phantom row', async () => {
  fail = 'POST';
  const p = addItem('groceries', 'Bread');
  const gone = remove('groceries', items()[2].id);
  const bar = toastEls[toastEls.length - 1];
  await p;
  bar.kids[1].on.click(); // Undo (the "Couldn't add" toast came after it)
  await gone;
  assert.deepEqual(items().map((i) => i.content), ['Milk', 'Eggs']);
});

test('calendar(): a "down" or stale month is asked again after 30 s, a good one after 5 minutes', async () => {
  const real = globalThis.fetch, clock = Date.now;
  let t = clock(), body, gets = 0;
  Date.now = () => t;
  globalThis.fetch = async () => { gets++; return new Response(JSON.stringify(body)); };
  try {
    for (const [i, flags, again] of [[1, { down: true }, true], [2, { stale: true }, true], [3, {}, false]]) {
      body = { events: [], ...flags };
      const read = () => calendar('2027-0' + i + '-01', '2027-0' + i + '-28');
      gets = 0;
      await read();
      t += 20000; await read(); assert.equal(gets, 1);
      t += 11000; await read(); assert.equal(gets, again ? 2 : 1);
    }
  } finally { globalThis.fetch = real; Date.now = clock; }
});

const lastToast = () => toastEls[toastEls.length - 1];

test('home check-off: gone from the screen at once, sent only after the Undo wait', async () => {
  const p = checkOff('groceries', 'a', 40);
  assert.equal(find('a').checked, true);
  assert.match(lastToast().textContent, /Checked off .Milk/);
  await sleep(20);
  assert.deepEqual(log, []);
  await p;
  assert.deepEqual(log.filter((l) => !/^GET/.test(l)), ['POST /a/check']);
  assert.equal(find('a').checked, true);
});

test('home check-off: Undo puts the row back and sends nothing, also for a repeating task', async () => {
  repeating = true;
  const p = checkOff('groceries', 'a', 40);
  lastToast().kids[1].on.click();
  await p; await sleep(60);
  assert.equal(find('a').checked, false);
  assert.deepEqual(log.filter((l) => !/^GET/.test(l)), []);
});

test('home check-off: a second one sends the first; unchecking during the wait sends no check', async () => {
  const a = checkOff('groceries', 'a', 40), b = checkOff('groceries', 'b', 40);
  await a;
  assert.deepEqual(log.filter((l) => !/^GET/.test(l)), ['POST /a/check']);
  await setChecked('groceries', 'b', false);
  await b;
  assert.deepEqual(log.filter((l) => !/^GET/.test(l)), ['POST /a/check', 'POST /b/uncheck']);
  assert.equal(find('b').checked, false);
});

test('home check-off: a refused save brings the row back', async () => {
  fail = 'POST';
  await checkOff('groceries', 'a', 10);
  assert.equal(find('a').checked, false);
  assert.ok(toasts.some((t) => /Couldn't save that change/.test(t)) || /Couldn't save that change/.test(lastToast().textContent));
});

test('home check-off: redraws at once, waits by default, and lets refreshes run again once sent', async () => {
  let draws = 0;
  subscribe(() => { draws++; });
  const p = checkOff('groceries', 'a');
  assert.ok(draws > 0);
  await sleep(40);
  assert.deepEqual(log, []);
  await checkOff('groceries', 'b', 10); // sends the first, then its own
  await p; await sleep(30);
  const before = stateGets;
  await refresh();
  assert.ok(stateGets > before);
});

test('home check-off: an id that is gone, before or during the wait, sends nothing and does not throw', async () => {
  await checkOff('groceries', 'zz', 10);
  const p = checkOff('groceries', 'a', 10);
  setState({ lists: { groceries: { items: [] } } });
  await p;
  assert.deepEqual(log.filter((l) => !/^GET/.test(l)), []);
});

test('home check-off: a refused save on a row the server snapshot does not have yet still brings it back', async () => {
  fail = 'POST';
  S.st.lists.groceries.items.push({ id: 'z', content: 'New', checked: false, sectionId: null });
  await checkOff('groceries', 'z', 10);
  assert.equal(find('z').checked, false);
});

test('home check-off: re-checked on the list screen during the wait, it is sent once and Undo leaves it checked', async () => {
  const p = checkOff('groceries', 'a', 40);
  await setChecked('groceries', 'a', false);
  await setChecked('groceries', 'a', true);
  await p;
  assert.deepEqual(log.filter((l) => !/^GET/.test(l)), ['POST /a/uncheck', 'POST /a/check']);
  const q = checkOff('groceries', 'b', 40);
  await setChecked('groceries', 'b', true);
  lastToast().kids[1].on.click(); // Undo, too late for this one
  await q;
  assert.equal(find('b').checked, true);
});

test('home check-off: the delayed send does not redraw at once', async () => {
  const p = checkOff('groceries', 'a', 10), seen = [];
  subscribe((why) => { seen.push(why); });
  await p;
  assert.ok(seen.length && !seen.includes('local'), seen.join());
});
