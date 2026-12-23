import { toasts, toastEls } from './dom-stub.js';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { resetToasts } from '../src/util.js';
import { S, setState, refresh, saveEvent, titleToSend, removeEvent, calVersion, resetHolds, calendar } from '../src/store.js';
import { pulse } from '../src/theme.js';

// A fake server: the feed is what /api/state returns; /api/events answers 200, or 500 when `fail` is set.
let feed, fail, sent;
const T = (hm) => '2026-10-21T' + hm + ':00-05:00';
const dentist = { title: 'Dentist', allDay: false, start: T('12:15'), end: T('13:15'), calendarName: 'Family', uid: 'u1', rid: null };
beforeEach(() => {
  resetHolds();
  feed = [dentist]; fail = false; sent = [];
  setState({ lists: { groceries: { items: [] } }, calendar: { events: feed.slice() } });
  toasts.length = 0; resetToasts();
});
globalThis.fetch = async (url, init = {}) => {
  const method = init.method || 'GET';
  if (method === 'GET') return new Response(JSON.stringify({ now: new Date().toISOString(), lists: { groceries: { items: [] } }, calendar: { events: feed }, events: feed })); // events: an /api/calendar read
  sent.push(method + ' ' + JSON.parse(init.body).title);
  return new Response(fail ? '{"error":"nope"}' : '{"ok":true}', { status: fail ? (fail === true ? 500 : fail) : 200 });
};
const titles = (a) => a.map((e) => e.title + ' ' + e.start.slice(11, 16)).sort();
const noTitle = { calendar: 'Family', uid: 'u1', rid: null, to: 'Family', scope: null, allDay: false, start: T('14:00'), end: T('15:00') };
const add = { calendar: 'Family', title: 'Piano', allDay: false, start: T('16:00'), end: T('17:00') };

test('add: on screen at once (state and the month list), pulsing; kept until the feed has it, then the feed copy alone', async () => {
  const month = [dentist];
  const p = saveEvent('POST', Object.assign({}, add), [month]);
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 12:15', 'Piano 16:00']);
  assert.deepEqual(titles(month), ['Dentist 12:15', 'Piano 16:00']);
  assert.equal(pulse(S.st.calendar.events[1]), ' pulse');
  await p;
  assert.deepEqual(toasts, ['Saved Piano']);
  await refresh(); // the feed hasn't caught up yet
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 12:15', 'Piano 16:00']);
  feed = [dentist, Object.assign({ calendarName: 'Family', uid: 'u2', rid: null }, add)];
  await refresh();
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 12:15', 'Piano 16:00']);
  assert.equal(S.st.calendar.events.filter((e) => e.saved).length, 0); // the feed's copy, not ours
});

test('edit: the old copy is hidden and the new one shown until the feed agrees', async () => {
  await saveEvent('PATCH', { calendar: 'Family', uid: 'u1', rid: null, to: 'Family', scope: null, title: 'Dentist', allDay: false, start: T('14:00'), end: T('15:00') }, [], dentist);
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 14:00']);
  await refresh(); // feed still has 12:15
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 14:00']);
  feed = [Object.assign({}, dentist, { start: T('14:00'), end: T('15:00') })];
  await refresh();
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 14:00']);
  assert.equal(S.st.calendar.events[0].saved, undefined);
});

test('a failed save rolls back: the add is gone, an edited event is back as it was, and it says so', async () => {
  fail = true;
  const month = [dentist];
  await saveEvent('POST', Object.assign({}, add), [month]);
  await saveEvent('PATCH', { calendar: 'Family', uid: 'u1', rid: null, to: 'Family', scope: null, title: 'Dentist', allDay: false, start: T('14:00'), end: T('15:00') }, [month], dentist);
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 12:15']);
  assert.deepEqual(titles(month), ['Dentist 12:15']);
  assert.deepEqual(toasts, ["Couldn't save PianoTry again", "Couldn't save DentistTry again"]);
  await refresh();
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 12:15']); // nothing left waiting in the overlay
});

test('"all" on a series is not drawn ahead: it waits for the feed', async () => {
  await saveEvent('PATCH', { calendar: 'Family', uid: 'u1', rid: 'r1', to: 'Family', scope: 'all', title: 'Dentist', allDay: false, start: T('14:00'), end: T('15:00') }, [], dentist);
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 12:15']);
  assert.deepEqual(sent, ['PATCH Dentist']);
});

test('a save the feed never shows stops being drawn after 8 minutes (past the server\'s 5 min feed cache); the pulse lasts only its 600 ms', async () => {
  await saveEvent('POST', Object.assign({}, add), []);
  const ev = S.st.calendar.events.find((e) => e.title === 'Piano');
  const real = Date.now;
  try {
    Date.now = () => real() + 1001;
    assert.equal(pulse(ev), '');
    Date.now = () => real() + 5 * 60000; // still held while the server may serve a feed from before the save
    await refresh();
    assert.deepEqual(titles(S.st.calendar.events), ['Dentist 12:15', 'Piano 16:00']);
    Date.now = () => real() + 8 * 60000 + 1;
    await refresh();
    assert.deepEqual(titles(S.st.calendar.events), ['Dentist 12:15']);
  } finally { Date.now = real; }
});

const edit = (extra) => Object.assign({ calendar: 'Family', uid: 'u1', rid: null, to: 'Family', scope: null, title: 'Dentist', allDay: false, start: T('12:15'), end: T('13:15') }, extra);
const who = (a) => a.map((e) => e.title + ' ' + e.start.slice(11, 16) + ' ' + e.calendarName).sort();

test('a person-only move stays drawn on the new person while the feed still has the old copy', async () => {
  await saveEvent('PATCH', edit({ to: 'John' }), [], dentist);
  assert.deepEqual(who(S.st.calendar.events), ['Dentist 12:15 John']);
  await refresh(); // feed: still Family
  assert.deepEqual(who(S.st.calendar.events), ['Dentist 12:15 John']);
  feed = [Object.assign({}, dentist, { calendarName: 'John' })];
  await refresh();
  assert.deepEqual(who(S.st.calendar.events), ['Dentist 12:15 John']);
  assert.equal(S.st.calendar.events[0].saved, undefined);
});

test('a second edit before the feed caught up replaces the first: one copy, the original stays hidden', async () => {
  await saveEvent('PATCH', edit({ start: T('14:00'), end: T('15:00') }), [], dentist);
  const first = S.st.calendar.events[0];
  await saveEvent('PATCH', edit({ start: T('15:00'), end: T('16:00') }), [], first);
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 15:00']);
  await refresh(); // feed: still 12:15
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 15:00']);
  feed = [Object.assign({}, dentist, { start: T('15:00'), end: T('16:00') })];
  await refresh();
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 15:00']);
});

test('deleting an edit still waiting for the feed: it stays gone; Undo brings the edited copy back', async () => {
  await saveEvent('PATCH', edit({ start: T('14:00'), end: T('15:00') }), [], dentist);
  const pending = S.st.calendar.events[0];
  let undo = null;
  const p = removeEvent(pending, null, [S.st.calendar.events], 50);
  assert.deepEqual(titles(S.st.calendar.events), []);
  await p;
  feed = []; // the feed has the delete: the pending 14:00 copy is not drawn again (a lagging feed shows the 12:15 original, as any delete does)
  await refresh();
  assert.deepEqual(titles(S.st.calendar.events), []);
  // Undo path: the toast's button
  feed = [dentist];
  setState({ lists: { groceries: { items: [] } }, calendar: { events: [dentist] } });
  await saveEvent('PATCH', edit({ start: T('14:00'), end: T('15:00') }), [], dentist);
  const p2 = removeEvent(S.st.calendar.events[0], null, [S.st.calendar.events], 5000);
  const { toastEls } = await import('./dom-stub.js');
  undo = toastEls[toastEls.length - 1];
  const btn = (function find(e) { if (e.on && e.on.click) return e; for (const k of e.kids || []) { const f = find(k); if (f) return f; } return null; })(undo);
  btn.on.click();
  await p2;
  await refresh(); // feed still 12:15: the pending 14:00 is drawn again, the original hidden
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 14:00']);
  feed = [Object.assign({}, dentist, { start: T('14:00'), end: T('15:00') })];
  await refresh();
});

test('a failed save also drops the month cache (a month read during the write holds the failed event)', async () => {
  fail = true;
  const v = calVersion();
  await saveEvent('POST', Object.assign({}, add), []);
  assert.equal(calVersion(), v + 1);
});

test('an add that the feed folds into a shared event (listed under another calendar) ends its overlay: no second copy', async () => {
  await saveEvent('POST', Object.assign({}, add, { calendar: 'John' }), []);
  feed = [dentist, Object.assign({ calendarName: 'Family', calendars: ['Family', 'John'], uid: 'u9', rid: null }, add)];
  await refresh();
  assert.deepEqual(who(S.st.calendar.events), ['Dentist 12:15 Family', 'Piano 16:00 Family']);
});

// Two quick edits whose answers come back in the given order: `results` is [first ok?, second ok?].
async function twoEdits(order, results) {
  const real = globalThis.fetch, wait = [];
  globalThis.fetch = (url, init = {}) => (init.method === 'PATCH' ? new Promise((r) => wait.push(r)) : real(url, init));
  const answer = (i) => wait[i](new Response(results[i] ? '{"ok":true}' : '{"error":"nope"}', { status: results[i] ? 200 : 500 }));
  const a = saveEvent('PATCH', edit({ start: T('14:00'), end: T('15:00') }), [], dentist);
  const b = saveEvent('PATCH', edit({ start: T('15:00'), end: T('16:00') }), [], S.st.calendar.events[0]);
  for (const i of order) { answer(i); await (i ? b : a); }
  globalThis.fetch = real;
  return titles(S.st.calendar.events);
}

test('out of order: the first edit fails after the second saved: the second stays, the original does not come back', async () => {
  assert.deepEqual(await twoEdits([1, 0], [false, true]), ['Dentist 15:00']);
  feed = [Object.assign({}, dentist, { start: T('15:00'), end: T('16:00') })];
  await refresh(); // the feed catches up: nothing left waiting for the next test
});
test('out of order: both fail, the first one last: the original is back', async () => {
  assert.deepEqual(await twoEdits([1, 0], [false, false]), ['Dentist 12:15']);
});
test('in order: the first fails, then the second fails too: the original is back, not the first edit', async () => {
  assert.deepEqual(await twoEdits([0, 1], [false, false]), ['Dentist 12:15']);
});
test('in order: the first saved, the second fails: the first edit shows', async () => {
  assert.deepEqual(await twoEdits([0, 1], [true, false]), ['Dentist 14:00']);
  feed = [Object.assign({}, dentist, { start: T('14:00'), end: T('15:00') })];
  await refresh();
});

test('calendar edits not set up (503): says to tell John, no Try again', async () => {
  fail = 503;
  await saveEvent('POST', Object.assign({}, add), []);
  assert.deepEqual(toasts, ["Calendar edits aren't set up yet. Tell John."]);
});

test('Try again on a failed add sends it again and it shows', async () => {
  fail = true;
  await saveEvent('POST', Object.assign({}, add), []);
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 12:15']);
  fail = false;
  const { toastEls } = await import('./dom-stub.js');
  toastEls[toastEls.length - 1].kids[1].on.click();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 12:15', 'Piano 16:00']);
  assert.deepEqual(sent, ['POST Piano', 'POST Piano']);
});

test('deleted while its edit is still saving, then the save fails: it stays gone; Undo does not draw the failed edit again', async () => {
  const real = globalThis.fetch; let answer;
  globalThis.fetch = (url, init = {}) => (init.method === 'PATCH' ? new Promise((r) => { answer = r; }) : real(url, init));
  const p = saveEvent('PATCH', edit({ start: T('14:00'), end: T('15:00') }), [], dentist);
  const edited = S.st.calendar.events[0];
  const gone = removeEvent(edited, null, [S.st.calendar.events], 60000);
  assert.deepEqual(titles(S.st.calendar.events), []);
  answer(new Response('{"error":"nope"}', { status: 500 })); await p;
  assert.deepEqual(titles(S.st.calendar.events), []); // the original did not come back under the delete
  globalThis.fetch = real;
  const { toastEls } = await import('./dom-stub.js');
  const btn = (function find(e) { if (e.on && e.on.click) return e; for (const k of e.kids || []) { const f = find(k); if (f) return f; } return null; })(toastEls[toastEls.length - 2]); // the Undo toast (the last is the failure)
  btn.on.click(); await gone;
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 12:15']); // at once: the original, not the failed edit
  await refresh(); // the feed still has the original; the failed edit is not overlaid
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 12:15']);
});

test('a shared event: edit and delete send its other copies (also); once moved to one person it has none', async () => {
  const real = globalThis.fetch, bodies = [];
  globalThis.fetch = (url, init = {}) => { if (init.method === 'PATCH' || init.method === 'DELETE') bodies.push(JSON.parse(init.body)); return real(url, init); };
  const also = [{ calendar: 'Mary', uid: 'm1', rid: null }];
  const shared = Object.assign({}, dentist, { calendars: ['Family', 'Mary'], also });
  setState({ lists: { groceries: { items: [] } }, calendar: { events: [shared] } });
  await removeEvent(shared, null, [S.st.calendar.events], 0);
  assert.deepEqual(bodies.pop().also, also);
  resetHolds(); // the rest edits the same event as if it had never been deleted
  setState({ lists: { groceries: { items: [] } }, calendar: { events: [shared] } });
  await saveEvent('PATCH', edit({ to: 'John', also }), [], shared);
  const moved = S.st.calendar.events.find((e) => e.saved);
  assert.equal(moved.calendarName, 'John');
  assert.equal(moved.uid, 'u1'); // John had no copy: the first one moved
  feed = [Object.assign({}, dentist, { calendarName: 'John' })]; await refresh(); // the feed catches up on that one
  setState({ lists: { groceries: { items: [] } }, calendar: { events: [shared] } });
  await saveEvent('PATCH', edit({ to: 'Mary', also }), [], shared);
  const toMary = S.st.calendar.events.find((e) => e.saved && e.calendarName === 'Mary');
  assert.equal(toMary.uid, 'm1'); // Mary's own copy is the one kept: later edits must name it
  assert.equal(toMary.also, undefined);
  feed = [shared]; await refresh(); // the feed still has both copies, folded: the move stays drawn
  assert.deepEqual(S.st.calendar.events.map((e) => [e.calendarName, e.uid]), [['Mary', 'm1']]);
  feed = [Object.assign({}, dentist, { calendarName: 'Mary', uid: 'm1' })]; await refresh();
  assert.deepEqual(S.st.calendar.events.map((e) => [e.calendarName, e.uid, !!e.saved]), [['Mary', 'm1', false]]);
  assert.equal(moved.also, undefined);
  assert.equal(moved.calendars, undefined);
  globalThis.fetch = real;
});

test('calendar writes wait 90 s, not the usual 25 s: a slow Google save that succeeds is not rolled back', async () => {
  await saveEvent('POST', Object.assign({}, add), []);
  assert.equal(globalThis.XMLHttpRequest.last.timeout, 90000);
  await removeEvent(S.st.calendar.events.filter((e) => e.title === 'Dentist')[0], null, [S.st.calendar.events], 1);
  await new Promise((r) => setTimeout(r, 20)); // the Undo wait, then the DELETE
  assert.equal(globalThis.XMLHttpRequest.last.method, 'DELETE');
  assert.equal(globalThis.XMLHttpRequest.last.timeout, 90000);
});

test('a delete stays hidden while a lagging feed still has it, whatever other days are read meanwhile; every copy of a shared one', async () => {
  const shared = Object.assign({}, dentist, { calendars: ['Family', 'John'], also: [{ calendar: 'John', uid: 'j1', rid: null }] });
  feed = [shared]; await refresh();
  await removeEvent(S.st.calendar.events[0], null, [S.st.calendar.events], 0);
  await refresh(); // the feed still has it
  assert.deepEqual(titles(S.st.calendar.events), []);
  feed = []; await refresh(); // another window without it must not end the hold
  feed = [Object.assign({}, dentist, { calendarName: 'John', uid: 'j1' })]; await refresh(); // a lagging feed shows John's copy alone
  assert.deepEqual(titles(S.st.calendar.events), []);
  const real = Date.now;
  try { Date.now = () => real() + 8 * 60000 + 1; await refresh(); } finally { Date.now = real; }
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 12:15']); // after the hold, the feed is believed
});

test('a day read that lands during the Undo wait does not bring the deleted event back; after Undo it shows again', async () => {
  const day = calendar('2026-10-21', '2026-10-21'); // the Day view's own read, still out when the delete is tapped
  const p = removeEvent(S.st.calendar.events[0], null, [S.st.calendar.events], 5000);
  assert.deepEqual(titles(await day), []); // the feed still has it: the Undo wait must hide it too
  const { toastEls } = await import('./dom-stub.js');
  const btn = (function find(e) { if (e.on && e.on.click) return e; for (const k of e.kids || []) { const f = find(k); if (f) return f; } return null; })(toastEls[toastEls.length - 1]);
  btn.on.click();
  await p;
  assert.deepEqual(sent, []); // Undo: nothing sent
  assert.deepEqual(titles(await calendar('2026-10-22', '2026-10-22')), ['Dentist 12:15']); // and a later read shows it again
});

test('an edit that leaves the name alone keeps showing it, in the event and in the message', async () => {
  await saveEvent('PATCH', noTitle, [], dentist);
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 14:00']);
  assert.ok(toasts.includes('Saved Dentist'), toasts.join());
});

test('an edit made while a rename is still out sends the new name too, so a failed rename is not lost', async () => {
  assert.equal(titleToSend(dentist, 'Dentist'), undefined);
  assert.equal(titleToSend(dentist, 'Orthodontist'), 'Orthodontist');
  fail = 502;
  const p = saveEvent('PATCH', Object.assign({}, noTitle, { title: 'Orthodontist' }), [], dentist);
  const copy = S.st.calendar.events[0];
  assert.equal(titleToSend(copy, 'Orthodontist'), 'Orthodontist');
  await p;
  fail = false;
  await saveEvent('PATCH', noTitle, [], dentist);
  assert.equal(titleToSend(S.st.calendar.events[0], 'Dentist'), undefined); // only its time changed: the name still stays home
});

test('a failed edit that left the name alone still says which event', async () => {
  fail = true;
  await saveEvent('PATCH', noTitle, [], dentist);
  assert.deepEqual(toasts, ["Couldn't save DentistTry again"]);
});

const tryAgain = async () => { fail = false; sent = []; toastEls[toastEls.length - 1].kids[1].on.click(); await new Promise((r) => setTimeout(r, 30)); };

test('two adds refused by the limit: the one Try again sends both', async () => {
  fail = 429;
  await saveEvent('POST', Object.assign({}, add), []);
  await saveEvent('POST', Object.assign({}, add, { title: 'Swim' }), []);
  await tryAgain();
  assert.deepEqual(sent.sort(), ['POST Piano', 'POST Swim']);
});

test('one event edited twice, both refused: Try again sends only the newer edit', async () => {
  fail = 429;
  await saveEvent('PATCH', edit({ title: 'E1' }), [], dentist);
  await saveEvent('PATCH', edit({ title: 'E2' }), [], dentist);
  await tryAgain();
  assert.deepEqual(sent, ['PATCH E2']);
});

test('two days of a series refused: both are resent; a day is not resent over a newer change to the whole series', async () => {
  const day = (rid) => Object.assign({}, dentist, { rid });
  fail = 429;
  await saveEvent('PATCH', edit({ rid: 'r1', scope: 'one', title: 'D1' }), [], day('r1'));
  await saveEvent('PATCH', edit({ rid: 'r2', scope: 'one', title: 'D2' }), [], day('r2'));
  await tryAgain();
  assert.deepEqual(sent.sort(), ['PATCH D1', 'PATCH D2']);
  fail = 429;
  await saveEvent('PATCH', edit({ rid: 'r1', scope: 'one', title: 'D3' }), [], day('r1'));
  fail = false;
  await saveEvent('PATCH', edit({ rid: 'r2', scope: 'all', title: 'All' }), [], day('r2'));
  const limit = toastEls.filter((e) => /Too many/.test(e.textContent)).pop();
  sent = []; limit.kids[1].on.click(); await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(sent, []);
});

test('an edit refused, then the event deleted and the delete undone: Try again still sends the edit', async () => {
  fail = 429;
  await saveEvent('PATCH', edit({ title: 'E1' }), [], dentist);
  const limit = toastEls[toastEls.length - 1];
  const del = removeEvent(S.st.calendar.events[0], null, [S.st.calendar.events]);
  toastEls[toastEls.length - 1].kids[1].on.click(); // Undo
  await del;
  fail = false; sent = [];
  limit.kids[1].on.click(); await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(sent, ['PATCH E1']);
});

test('an event delete refused, then the event changed: Try again does not delete it', async () => {
  fail = 429;
  await removeEvent(S.st.calendar.events[0], null, [S.st.calendar.events], 0);
  const limit = toastEls[toastEls.length - 1];
  fail = false;
  await saveEvent('PATCH', edit({ title: 'E1' }), [], dentist);
  sent = []; limit.kids[1].on.click(); await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(sent, []);
});

test('two events with one uid on two calendars, both refused: both are resent', async () => {
  const mary = Object.assign({}, dentist, { calendarName: 'Mary', title: 'Dentist (Mary)' });
  fail = 429;
  await saveEvent('PATCH', edit({ title: 'E1' }), [], dentist);
  await saveEvent('PATCH', edit({ calendar: 'Mary', to: 'Mary', title: 'E2' }), [], mary);
  await tryAgain();
  assert.deepEqual(sent.sort(), ['PATCH E1', 'PATCH E2']);
});

test('a cached calendar read hides a delete still waiting for Undo, and shows the event again after Undo', async () => {
  const week = () => calendar('2026-10-18', '2026-10-24'); // Day view shows any day of the week from this one read
  await week();
  const del = removeEvent(S.st.calendar.events[0], null, [S.st.calendar.events]); // as from Home: the week's list isn't on screen
  assert.deepEqual(titles(await week()), []);
  toastEls[toastEls.length - 1].kids[1].on.click(); // Undo
  await del;
  assert.deepEqual(titles(await week()), ['Dentist 12:15']);
});

test('Undo and a refused delete both make open views read again, so the event comes back on them', async () => {
  const before = () => calVersion();
  const del = removeEvent(S.st.calendar.events[0], null, [S.st.calendar.events]);
  let v = before(); // a view that reads now gets a list without the event
  toastEls[toastEls.length - 1].kids[1].on.click(); // Undo
  await del;
  assert.notEqual(calVersion(), v);
  fail = 429; v = before();
  await removeEvent(S.st.calendar.events[0], null, [S.st.calendar.events], 0);
  assert.notEqual(calVersion(), v);
});

test('a read from the cache does not count as the feed confirming an edit; and a view changing its list leaves the cache alone', async () => {
  const week = () => calendar('2026-10-18', '2026-10-24');
  (await week()).push(Object.assign({}, dentist, { title: 'Scribble' }));
  assert.deepEqual(titles(await week()), ['Dentist 12:15']);
  feed = [Object.assign({}, dentist, { start: T('12:15') })];
  await saveEvent('PATCH', edit({ title: 'Dentist', start: T('14:00'), end: T('15:00') }), [], dentist);
  await week(); // the lagging feed, read and cached: still 12:15
  const moved = S.st.calendar.events.find((e) => e.title === 'Dentist');
  const back = saveEvent('PATCH', edit({ title: 'Dentist', start: T('12:15'), end: T('13:15') }), [], moved);
  await week(); // another day of the week, the save still out: the old 12:15 copy must not end the hold
  await back; // the feed catches up with the first move only
  feed = [Object.assign({}, dentist, { start: T('14:00'), end: T('15:00') })];
  await refresh();
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 12:15']);
});
