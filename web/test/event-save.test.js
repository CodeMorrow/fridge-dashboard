import { toasts } from './dom-stub.js';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { S, setState, refresh, saveEvent } from '../src/store.js';
import { pulse } from '../src/theme.js';

// A fake server: the feed is what /api/state returns; /api/events answers 200, or 500 when `fail` is set.
let feed, fail, sent;
const T = (hm) => '2026-10-21T' + hm + ':00-05:00';
const dentist = { title: 'Dentist', allDay: false, start: T('12:15'), end: T('13:15'), calendarName: 'Family', uid: 'u1', rid: null };
beforeEach(() => {
  feed = [dentist]; fail = false; sent = [];
  setState({ lists: { groceries: { items: [] } }, calendar: { events: feed.slice() } });
  toasts.length = 0;
});
globalThis.fetch = async (url, init = {}) => {
  const method = init.method || 'GET';
  if (method === 'GET') return new Response(JSON.stringify({ now: new Date().toISOString(), lists: { groceries: { items: [] } }, calendar: { events: feed } }));
  sent.push(method + ' ' + JSON.parse(init.body).title);
  return new Response(fail ? '{"error":"nope"}' : '{"ok":true}', { status: fail ? 500 : 200 });
};
const titles = (a) => a.map((e) => e.title + ' ' + e.start.slice(11, 16)).sort();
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
  assert.deepEqual(toasts, ["Couldn't save Piano", "Couldn't save Dentist"]);
  await refresh();
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 12:15']); // nothing left waiting in the overlay
});

test('"all" on a series is not drawn ahead: it waits for the feed', async () => {
  await saveEvent('PATCH', { calendar: 'Family', uid: 'u1', rid: 'r1', to: 'Family', scope: 'all', title: 'Dentist', allDay: false, start: T('14:00'), end: T('15:00') }, [], dentist);
  assert.deepEqual(titles(S.st.calendar.events), ['Dentist 12:15']);
  assert.deepEqual(sent, ['PATCH Dentist']);
});

test('a save the feed never shows stops being drawn after 2 minutes; the pulse lasts only its first second', async () => {
  await saveEvent('POST', Object.assign({}, add), []);
  const ev = S.st.calendar.events.find((e) => e.title === 'Piano');
  const real = Date.now;
  try {
    Date.now = () => real() + 1001;
    assert.equal(pulse(ev), '');
    Date.now = () => real() + 120001;
    await refresh();
    assert.deepEqual(titles(S.st.calendar.events), ['Dentist 12:15']);
  } finally { Date.now = real; }
});
