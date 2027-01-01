import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGcal } from '../src/adapters/gcal.js';
import { createGoogleEvents, createMockEvents, updateCopies, removeCopies } from '../src/events.js';
import { parseGoogle, googleCalendarId } from '../src/config.js';

const SECRET = 'refresh_secret_9', CAL = 'family123@group.calendar.google.com';
const json = (status, body) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// A tiny stand-in for Google's token endpoint and Calendar API v3 (shapes from the official reference: items, recurringEventId,
// originalStartTime, 204 on delete, 410 for an event already deleted).
function fakeGoogle() {
  const f = { events: [], calls: [], patches: [], tokens: 0, fail: null, lose: 0, grant: true, expire: false };
  f.fetch = async (url, init) => {
    const u = new URL(url), method = init.method || 'GET';
    if (u.hostname === 'oauth2.googleapis.com') {
      f.calls.push('TOKEN');
      if (!f.grant || init.body.get('refresh_token') !== SECRET) return json(400, { error: 'invalid_grant' });
      return json(200, { access_token: 'at' + ++f.tokens, expires_in: 3599 });
    }
    const path = decodeURIComponent(u.pathname.replace('/calendar/v3', ''));
    f.calls.push(`${method} ${path}${u.search ? decodeURIComponent(u.search) : ''}`);
    if (f.fail) return json(f.fail, { error: { message: 'Backend Error' } });
    if (f.expire) { f.expire = false; return json(401, { error: { message: 'Invalid Credentials' } }); }
    if (init.headers.authorization !== 'Bearer at' + f.tokens) return json(401, { error: { message: 'Invalid Credentials' } });
    const body = init.body ? JSON.parse(init.body) : null;
    const m = path.match(/^\/calendars\/([^/]+)\/events(?:\/([^/]+)(\/instances|\/move)?)?$/);
    const cal = m[1], id = m[2], live = (e) => e.cal === cal && e.status !== 'cancelled';
    if (!id && method === 'GET') return json(200, { items: f.events.filter((e) => live(e) && e.iCalUID === u.searchParams.get('iCalUID')) });
    if (!id && method === 'POST') {
      if (body.id && f.events.some((x) => x.id === body.id)) return json(409, { error: { message: 'The requested identifier already exists.' } });
      const e = { id: 'n' + f.events.length, cal, iCalUID: 'n@google.com', ...body };
      f.events.push(e);
      if (f.lose) { f.lose--; throw new TypeError('fetch failed'); } // saved, but the reply never arrives
      return json(200, e);
    }
    const e = f.events.find((x) => x.cal === cal && x.id === id);
    if (!e) return json(404, { error: { message: 'Not Found' } });
    if (e.status === 'cancelled') return json(410, { error: { message: 'Resource has been deleted' } });
    if (m[3] === '/instances') {
      const os = u.searchParams.get('originalStart');
      const at = os.length === 10 ? os.replace(/-/g, '') : new Date(os).toISOString().replace(/[-:]|\.000/g, '');
      let i = f.events.find((x) => x.id === `${id}_${at}`);
      if (!i) f.events.push(i = { id: `${id}_${at}`, cal, iCalUID: e.iCalUID, recurringEventId: id, summary: e.summary, ...(os.length === 10
        ? { start: { date: os }, end: { date: new Date(Date.parse(os) + Date.parse(e.end.date) - Date.parse(e.start.date)).toISOString().slice(0, 10) } }
        : { start: { dateTime: os }, end: { dateTime: new Date(Date.parse(os) + Date.parse(e.end.dateTime) - Date.parse(e.start.dateTime)).toISOString() } }) });
      return json(200, { items: i.status === 'cancelled' ? [] : [i] });
    }
    if (m[3] === '/move') { e.cal = u.searchParams.get('destination'); return json(200, e); }
    if (method === 'PATCH') { f.patches.push(body); for (const k of ['start', 'end']) if (body[k]) e[k] = { ...e[k], ...body[k] }; if (body.summary) e.summary = body.summary; return json(200, e); }
    if (method === 'DELETE') { e.status = 'cancelled'; return new Response(null, { status: 204 }); }
    return json(400, { error: { message: 'unexpected' } });
  };
  return f;
}
function setup() {
  const f = fakeGoogle();
  let refreshed = 0;
  const g = createGcal({ clientId: 'cid', clientSecret: 'cs', refreshToken: SECRET, fetchFn: f.fetch });
  const store = createGoogleEvents(g, new Map([['Family', CAL], ['John', 'john@example.com']]), ['Family', 'John'], () => refreshed++);
  f.events.push(
    { id: 'one', cal: CAL, iCalUID: 'one@google.com', summary: 'Dentist', start: { dateTime: '2026-10-22T15:00:00Z' }, end: { dateTime: '2026-10-22T16:00:00Z' } },
    { id: 'wk', cal: CAL, iCalUID: 'wk@google.com', summary: 'Soccer', recurrence: ['RRULE:FREQ=WEEKLY'], start: { dateTime: '2026-09-01T22:30:00Z', timeZone: 'America/Chicago' }, end: { dateTime: '2026-09-01T23:30:00Z', timeZone: 'America/Chicago' } },
    { id: 'wk_20260922T223000Z', cal: CAL, iCalUID: 'wk@google.com', recurringEventId: 'wk', summary: 'Soccer (moved)' },
  );
  return { f, store, refreshed: () => refreshed };
}
const timed = (s, e, extra) => ({ calendar: 'Family', title: 'Haircut', allDay: false, start: s, end: e, ...extra });

test('add: timed and all-day bodies, Chicago zone; the feeds are re-read after the write', async () => {
  const { f, store, refreshed } = setup();
  await store.add(timed('2026-10-22T14:00:00.000Z', '2026-10-22T14:30:00.000Z'));
  await store.add({ calendar: 'John', title: 'Trip', allDay: true, start: '2026-10-23', end: '2026-10-25' });
  const [a, b] = f.events.slice(-2);
  assert.deepEqual([a.cal, a.summary, a.start], [CAL, 'Haircut', { date: null, dateTime: '2026-10-22T14:00:00.000Z', timeZone: 'America/Chicago' }]);
  assert.deepEqual([b.cal, b.start.date, b.end.date, b.start.dateTime], ['john@example.com', '2026-10-23', '2026-10-25', null]);
  assert.equal(refreshed(), 2);
  assert.equal(f.calls.filter((c) => c === 'TOKEN').length, 1, 'access token reused');
});

test('one-off: edit patches it (switching to all day clears the time), moves it to another person, deletes it; scope is ignored', async () => {
  const { f, store } = setup();
  const ref = { calendar: 'Family', uid: 'one@google.com', rid: null };
  await store.update(ref, { calendar: 'Family', title: 'Dentist (kids)', allDay: true, start: '2026-10-22', end: '2026-10-23' }, 'all');
  const e = f.events.find((x) => x.id === 'one');
  assert.deepEqual([e.summary, e.start.date, e.start.dateTime], ['Dentist (kids)', '2026-10-22', null]);
  await store.update(ref, timed('2026-10-22T15:00:00Z', '2026-10-22T16:00:00Z', { calendar: 'John' }), null);
  assert.equal(e.cal, 'john@example.com');
  assert.ok(f.calls.includes(`POST /calendars/${CAL}/events/one/move?destination=john@example.com`));
  await store.remove({ ...ref, calendar: 'John' }, null);
  assert.equal(e.status, 'cancelled');
  await assert.rejects(store.remove({ ...ref, calendar: 'John' }, null), { status: 404 });
});

test('an edit without a title leaves the name alone, on Google and on sample events', async () => {
  const { f, store } = setup();
  delete f.events[0].summary; // an untitled event
  const { title, ...v } = timed('2026-10-22T17:00:00.000Z', '2026-10-22T18:00:00.000Z');
  await store.update({ calendar: 'Family', uid: 'one@google.com', rid: null }, v, null);
  assert.equal('summary' in f.patches[0], false);
  assert.equal(f.events[0].start.dateTime, '2026-10-22T17:00:00.000Z');
  const cal = { events: [{ id: 'e1', title: 'Dentist', calendarName: 'Family' }] };
  await createMockEvents(cal, ['Family']).update({ calendar: 'Family', uid: 'e1' }, v);
  assert.deepEqual([cal.events[0].title, cal.events[0].start], ['Dentist', '2026-10-22T17:00:00.000Z']);
});

test('repeating: "one" changes or deletes that instance by its first start; a moved instance is found by rid, not its new time', async () => {
  const { f, store } = setup();
  const ref = { calendar: 'Family', uid: 'wk@google.com', rid: '2026-09-22T22:30:00.000Z' };
  await store.update(ref, timed('2026-09-22T23:30:00.000Z', '2026-09-23T00:30:00.000Z', { title: 'Soccer late' }), 'one');
  assert.equal(f.events.find((x) => x.id === 'wk_20260922T223000Z').summary, 'Soccer late');
  assert.equal(f.events.find((x) => x.id === 'wk').summary, 'Soccer', 'the series is untouched');
  await store.remove({ ...ref, rid: '2026-09-29T22:30:00.000Z' }, 'one');
  assert.ok(f.calls.includes(`GET /calendars/${CAL}/events/wk/instances?originalStart=2026-09-29T22:30:00.000Z`));
  assert.equal(f.calls.at(-1), `DELETE /calendars/${CAL}/events/wk_20260929T223000Z`);
  await assert.rejects(store.update({ ...ref, rid: null }, timed('2026-09-22T23:30:00Z', '2026-09-23T00:30:00Z'), null), { status: 400 }, 'a series needs a scope or a rid');
  await assert.rejects(store.remove({ ...ref, rid: null }, null), { status: 400 });
  await assert.rejects(store.update(ref, timed('2026-09-22T23:30:00Z', '2026-09-23T00:30:00Z', { calendar: 'John' }), null), { status: 400 }, 'nor can it with no scope');
  await assert.rejects(store.update(ref, timed('2026-09-22T23:30:00Z', '2026-09-23T00:30:00Z', { calendar: 'John' }), 'one'), { status: 400 }, 'one instance cannot change person');
});

test('repeating "all": the series keeps its first day and takes the new time of day and length; a new day is refused', async () => {
  const { f, store } = setup();
  const ref = { calendar: 'Family', uid: 'wk@google.com', rid: '2026-10-20T22:30:00.000Z' }; // Tue Oct 20 17:30 CDT
  // Nov 3 is after the DST change, but the instance edited is Oct 20 (CDT): 18:00 wall time, 90 minutes
  await store.update(ref, timed('2026-10-20T23:00:00.000Z', '2026-10-21T00:30:00.000Z', { title: 'Soccer' }), 'all');
  const e = f.events.find((x) => x.id === 'wk');
  assert.deepEqual([e.start.dateTime, e.end.dateTime], ['2026-09-01T23:00:00.000Z', '2026-09-02T00:30:00.000Z']); // Sep 1 18:00 CDT
  await assert.rejects(store.update(ref, timed('2026-10-21T23:00:00.000Z', '2026-10-22T00:00:00.000Z'), 'all'), { status: 400 });
  await store.remove(ref, 'all');
  assert.equal(e.status, 'cancelled');
});

test('repeating "all" with the same time of day and length sends only the title (Google would reset single-day edits)', async () => {
  const { f, store } = setup();
  const ref = { calendar: 'Family', uid: 'wk@google.com', rid: '2026-10-20T22:30:00.000Z' };
  await store.update(ref, timed('2026-10-20T22:30:00.000Z', '2026-10-20T23:30:00.000Z', { title: 'Soccer!' }), 'all');
  assert.deepEqual(f.patches.at(-1), { summary: 'Soccer!' });
  await store.update(ref, timed('2026-10-20T22:30:00.000Z', '2026-10-20T23:45:00.000Z', { title: 'Soccer!' }), 'all'); // 15 min longer: times go
  assert.equal(f.patches.at(-1).end.dateTime, '2026-09-01T23:45:00.000Z');
  await store.update(ref, { calendar: 'Family', title: 'Soccer!', allDay: true, start: '2026-10-20', end: '2026-10-21' }, 'all'); // timed -> all day: times go
  assert.equal(f.patches.at(-1).start.date, '2026-09-01');
});

// One day of the series moved by itself on a phone: Tue Oct 20 from 17:30-18:30 to 19:00-20:00 CDT.
const REF = { calendar: 'Family', uid: 'wk@google.com', rid: '2026-10-20T22:30:00.000Z' };
const movedDay = (f, x) => f.events.push({ id: 'wk_20261020T223000Z', cal: CAL, iCalUID: 'wk@google.com', recurringEventId: 'wk', summary: 'Soccer', start: { dateTime: '2026-10-20T19:00:00-05:00' }, end: { dateTime: '2026-10-20T20:00:00-05:00' }, ...x });

test('repeating "all" from a day moved by itself: a new title leaves the series\' times alone; a new time still reaches every day', async () => {
  const { f, store } = setup();
  movedDay(f);
  const undo = await store.update(REF, timed('2026-10-21T00:00:00.000Z', '2026-10-21T01:00:00.000Z', { title: 'Soccer!' }), 'all');
  assert.deepEqual(f.patches, [{ summary: 'Soccer!' }]);
  await undo();
  assert.deepEqual(f.patches.at(-1), { summary: 'Soccer' }, 'the undo sends no times either');
  await store.update(REF, timed('2026-10-21T00:15:00.000Z', '2026-10-21T01:15:00.000Z'), 'all'); // 19:15
  assert.deepEqual([f.patches.at(-1).start.dateTime, f.patches.at(-1).end.dateTime], ['2026-09-02T00:15:00.000Z', '2026-09-02T01:15:00.000Z']);
  // back to the series' own time: new for this day, so it is sent (Google then puts this day back too)
  f.events.find((e) => e.id === 'wk').start.dateTime = '2026-09-01T22:30:00Z';
  await store.update(REF, timed('2026-10-20T22:30:00.000Z', '2026-10-20T23:30:00.000Z'), 'all');
  assert.equal(f.patches.at(-1).start.dateTime, '2026-09-01T22:30:00.000Z');
  // a later start only
  await store.update(REF, timed('2026-10-21T00:15:00.000Z', '2026-10-21T01:00:00.000Z'), 'all');
  assert.equal(f.patches.at(-1).start.dateTime, '2026-09-02T00:15:00.000Z');
  // same start, other length; then the same clock times, a day longer
  await store.update(REF, timed('2026-10-21T00:00:00.000Z', '2026-10-21T01:15:00.000Z'), 'all');
  assert.equal(f.patches.at(-1).end.dateTime, '2026-09-02T01:15:00.000Z');
  await store.update(REF, timed('2026-10-21T00:00:00.000Z', '2026-10-22T01:00:00.000Z'), 'all');
  assert.equal(f.patches.at(-1).end.dateTime, '2026-09-03T01:00:00.000Z');
});

test('repeating "all", all-day series: the length is compared with the tapped day\'s own', async () => {
  const { f, store } = setup();
  f.events.push(
    { id: 'ad', cal: CAL, iCalUID: 'ad@google.com', summary: 'Camp', recurrence: ['RRULE:FREQ=WEEKLY'], start: { date: '2026-09-01' }, end: { date: '2026-09-02' } },
    { id: 'ad_20261020', cal: CAL, iCalUID: 'ad@google.com', recurringEventId: 'ad', summary: 'Camp', start: { date: '2026-10-20' }, end: { date: '2026-10-23' } }, // 3 days, this one only
  );
  const ref = { calendar: 'Family', uid: 'ad@google.com', rid: '2026-10-20' }, v = { calendar: 'Family', title: 'Camp!', allDay: true, start: '2026-10-20' };
  await store.update(ref, { ...v, end: '2026-10-23' }, 'all');
  assert.deepEqual(f.patches, [{ summary: 'Camp!' }]);
  await store.update({ ...ref, rid: '2026-10-27' }, { ...v, start: '2026-10-27', end: '2026-10-28' }, 'all'); // a day never changed by itself
  assert.deepEqual(f.patches.at(-1), { summary: 'Camp!' });
  await store.update(ref, { ...v, end: '2026-10-22' }, 'all');
  assert.deepEqual([f.patches.at(-1).start.date, f.patches.at(-1).end.date], ['2026-09-01', '2026-09-03']);
});

test('repeating "all" after a DST change, and across one: the same wall-clock times send only the title', async () => {
  const { f, store } = setup();
  await store.update({ ...REF, rid: '2026-11-03T23:30:00.000Z' }, timed('2026-11-03T23:30:00.000Z', '2026-11-04T00:30:00.000Z'), 'all'); // 17:30 CST, series made in CDT
  assert.deepEqual(f.patches.at(-1), { summary: 'Haircut' });
  // Nov 1: 1:30 AM comes twice. The page can only name the first (CDT); Google has the second (CST).
  f.events.push({ id: 'wk_20261101T073000Z', cal: CAL, iCalUID: 'wk@google.com', recurringEventId: 'wk', start: { dateTime: '2026-11-01T01:30:00-06:00' }, end: { dateTime: '2026-11-01T03:00:00-06:00' } });
  await store.update({ ...REF, rid: '2026-11-01T07:30:00.000Z' }, timed('2026-11-01T06:30:00.000Z', '2026-11-01T09:00:00.000Z'), 'all');
  assert.deepEqual(f.patches.at(-1), { summary: 'Haircut' });
});

test('repeating "all": a 24-hour day made all day is a change, though midnight UTC reads as its 7 PM', async () => {
  const { f, store } = setup();
  movedDay(f, { end: { dateTime: '2026-10-21T19:00:00-05:00' } });
  await store.update(REF, { calendar: 'Family', title: 'Camp', allDay: true, start: '2026-10-20', end: '2026-10-21' }, 'all');
  assert.equal(f.patches.at(-1).start.date, '2026-09-01');
});

test('repeating "all" when the tapped day no longer exists (an earlier try moved the series): compared with the series, not a 404', async () => {
  const { f, store } = setup();
  movedDay(f, { status: 'cancelled' });
  await store.update(REF, timed('2026-10-20T22:30:00.000Z', '2026-10-20T23:30:00.000Z'), 'all');
  assert.deepEqual(f.patches.at(-1), { summary: 'Haircut' });
  await store.update(REF, timed('2026-10-20T23:00:00.000Z', '2026-10-21T00:00:00.000Z'), 'all');
  assert.equal(f.patches.at(-1).start.dateTime, '2026-09-01T23:00:00.000Z');
});

test('repeating "all" to another person: the tapped day is read from the calendar it is on; a new title and the move, no times', async () => {
  const { f, store } = setup();
  movedDay(f);
  await store.update(REF, timed('2026-10-21T00:00:00.000Z', '2026-10-21T01:00:00.000Z', { calendar: 'John' }), 'all');
  assert.deepEqual(f.patches, [{ summary: 'Haircut' }]);
  assert.equal(f.events.find((e) => e.id === 'wk').cal, 'john@example.com');
});

test('repeating "all" when the tapped day cannot be read: the save fails and nothing is changed', async () => {
  const { f } = setup();
  movedDay(f);
  const g = createGcal({ clientId: 'c', clientSecret: 's', refreshToken: SECRET, fetchFn: (u, i) => (String(u).includes('/instances') ? Promise.resolve(json(500, { error: { message: 'Backend Error' } })) : f.fetch(u, i)) });
  const s2 = createGoogleEvents(g, new Map([['Family', CAL]]), ['Family']);
  await assert.rejects(s2.update(REF, timed('2026-10-21T00:00:00.000Z', '2026-10-21T01:00:00.000Z'), 'all'), { status: 502 });
  assert.deepEqual(f.patches, []);
});

test('repeating "all" on a shared event: no copy gets times for a new title, and a failed second copy puts back only the title', async () => {
  const { f, store } = setup();
  movedDay(f);
  const john = { cal: 'john@example.com', iCalUID: 'jw@google.com' }; // John's own series starts at another time; this day matches Family's, so they show as one
  f.events.push(
    { ...john, id: 'jw', summary: 'Soccer', recurrence: ['RRULE:FREQ=WEEKLY'], start: { dateTime: '2026-09-08T21:00:00Z' }, end: { dateTime: '2026-09-08T22:00:00Z' } },
    { ...john, id: 'jw_20261020T210000Z', recurringEventId: 'jw', summary: 'Soccer', start: { dateTime: '2026-10-21T00:00:00Z' }, end: { dateTime: '2026-10-21T01:00:00Z' } },
  );
  const refs = [REF, { calendar: 'John', uid: 'jw@google.com', rid: '2026-10-20T21:00:00.000Z' }];
  const v = timed('2026-10-21T00:00:00.000Z', '2026-10-21T01:00:00.000Z', { title: 'Soccer!' });
  await updateCopies(store, refs, v, 'all');
  assert.deepEqual(f.patches, [{ summary: 'Soccer!' }, { summary: 'Soccer!' }]);
  f.events.find((e) => e.id === 'jw').status = 'cancelled';
  await assert.rejects(updateCopies(store, refs, { ...v, title: 'Soccer 2' }, 'all'), { status: 404 });
  assert.deepEqual(f.patches.slice(2), [{ summary: 'Soccer 2' }, { summary: 'Soccer!' }]);
});

test('add: a lost reply is tried again with the same id; Google already has it (409), so one copy, no error', async () => {
  const { f, store } = setup();
  const n = f.events.length;
  f.lose = 1;
  await store.add(timed('2026-10-22T14:00:00Z', '2026-10-22T15:00:00Z'));
  assert.equal(f.events.length, n + 1);
  assert.match(f.events[n].id, /^[0-9a-f]{32}$/);
  assert.equal(f.calls.filter((c) => c.startsWith('POST')).length, 2);
  f.fail = 403; // a clear refusal: nothing was added, so no second try
  await store.add(timed('2026-10-23T14:00:00Z', '2026-10-23T15:00:00Z')).catch(() => {});
  assert.equal(f.calls.filter((c) => c.startsWith('POST')).length, 3);
});

test('Google failures: 5xx is a 502, an expired access token is renewed once, a revoked sign-in says so', async () => {
  const { f, store } = setup();
  const ref = { calendar: 'Family', uid: 'one@google.com', rid: null };
  f.expire = true;
  await store.remove(ref, null);
  assert.equal(f.calls.filter((c) => c === 'TOKEN').length, 2);
  f.fail = 503;
  const err = await store.add(timed('2026-10-22T14:00:00Z', '2026-10-22T15:00:00Z')).catch((e) => e);
  assert.equal(err.status, 502);
  f.fail = null;
  const s2 = setup();
  s2.f.grant = false;
  const e2 = await s2.store.add(timed('2026-10-22T14:00:00Z', '2026-10-22T15:00:00Z')).catch((e) => e);
  assert.deepEqual([e2.status, /sign in again/.test(e2.message)], [502, true]);
  assert.ok(!e2.message.includes(SECRET) && !err.message.includes(SECRET));
});

test('sample store: add, edit, move, delete on the sample week', async () => {
  const cal = { events: [{ id: 'e1', title: 'A', start: '2026-10-22', end: '2026-10-23', allDay: true, calendarName: 'Family' }] };
  const s = createMockEvents(cal, ['Family', 'John']);
  await s.update({ calendar: 'Family', uid: 'e1' }, { calendar: 'John', title: 'B', allDay: true, start: '2026-10-22', end: '2026-10-23' });
  assert.deepEqual([cal.events[0].title, cal.events[0].calendarName], ['B', 'John']);
  await s.add({ calendar: 'Family', title: 'C', allDay: true, start: '2026-10-24', end: '2026-10-25' });
  await s.remove({ calendar: 'John', uid: 'e1' });
  assert.deepEqual(cal.events.map((e) => e.title), ['C']);
  s.reset();
  assert.deepEqual(cal.events.map((e) => e.title), ['A']);
});

test('config: Google sign-in is all or nothing; the calendar ID comes from a secret iCal address', () => {
  assert.equal(parseGoogle({}), null);
  assert.throws(() => parseGoogle({ GOOGLE_CLIENT_ID: 'x' }), /together/);
  assert.equal(googleCalendarId('https://calendar.google.com/calendar/ical/family123%40group.calendar.google.com/private-abc/basic.ics'), CAL);
  assert.equal(googleCalendarId('https://calendar.google.com/calendar/ical/john%40gmail.com/private-abc/basic.ics'), 'john@gmail.com');
  assert.equal(googleCalendarId('https://example.com/calendar/ical/x/private-a/basic.ics'), null);
  assert.equal(googleCalendarId('https://calendar.google.com/calendar/ical/bad%E0%A4%A/private-a/basic.ics'), null);
  assert.equal(googleCalendarId('https://www.huskers.com/calendar.ashx/calendar.ics?sport_id=1'), null);
});

test('shared copies: an edit whose second copy fails puts the first back, so they still match (Google)', async () => {
  const { f, store } = setup();
  f.events.push({ id: 'j1', cal: 'john@example.com', iCalUID: 'one@google.com', summary: 'Dentist', start: { dateTime: '2026-10-22T15:00:00Z' }, end: { dateTime: '2026-10-22T16:00:00Z' } });
  const real = f.fetch;
  f.fetch = (u, i) => (String(u).includes('john%40example.com') && i.method === 'PATCH' ? Promise.resolve(json(500, { error: { message: 'Backend Error' } })) : real(u, i));
  const g = createGcal({ clientId: 'c', clientSecret: 's', refreshToken: SECRET, fetchFn: (u, i) => f.fetch(u, i) });
  const s2 = createGoogleEvents(g, new Map([['Family', CAL], ['John', 'john@example.com']]), ['Family', 'John']);
  const refs = [{ calendar: 'Family', uid: 'one@google.com', rid: null }, { calendar: 'John', uid: 'one@google.com', rid: null }];
  await assert.rejects(updateCopies(s2, refs, timed('2026-10-22T17:00:00.000Z', '2026-10-22T18:00:00.000Z', { title: 'Dentist 2' })), /google/);
  const fam = f.events.find((e) => e.id === 'one');
  assert.equal(fam.summary, 'Dentist');
  assert.equal(Date.parse(fam.start.dateTime), Date.parse('2026-10-22T15:00:00Z'));
});

test('moving to another person: a failed move puts the patch back, so the event is as it was; a done move\'s undo patches the new calendar', async () => {
  const { f, store } = setup();
  const real = f.fetch;
  f.fetch = (u, i) => (String(u).includes('/move') ? Promise.resolve(json(503, { error: { message: 'Backend Error' } })) : real(u, i));
  const g = createGcal({ clientId: 'c', clientSecret: 's', refreshToken: SECRET, fetchFn: (u, i) => f.fetch(u, i) });
  const s2 = createGoogleEvents(g, new Map([['Family', CAL], ['John', 'john@example.com']]), ['Family', 'John']);
  const ref = { calendar: 'Family', uid: 'one@google.com', rid: null };
  await assert.rejects(s2.update(ref, timed('2026-10-22T17:00:00.000Z', '2026-10-22T18:00:00.000Z', { calendar: 'John', title: 'Dentist 2' })), { status: 502 });
  const one = f.events.find((e) => e.id === 'one');
  assert.deepEqual([one.cal, one.summary, Date.parse(one.start.dateTime)], [CAL, 'Dentist', Date.parse('2026-10-22T15:00:00Z')]);
  f.fetch = real;
  const undo = await store.update(ref, timed('2026-10-22T17:00:00.000Z', '2026-10-22T18:00:00.000Z', { calendar: 'John', title: 'Dentist 3' }));
  assert.equal(one.cal, 'john@example.com');
  await undo();
  assert.deepEqual([one.cal, one.summary], ['john@example.com', 'Dentist']);
});

test('moving to another person: if the put-back fails too, the edit stays, the error still offers Try again, and Try again finishes it', async () => {
  const { f, store } = setup();
  const real = f.fetch;
  let patches = 0;
  f.fetch = (u, i) => (String(u).includes('/move') || (i.method === 'PATCH' && ++patches === 2) ? Promise.resolve(json(503, { error: { message: 'Backend Error' } })) : real(u, i));
  const g = createGcal({ clientId: 'c', clientSecret: 's', refreshToken: SECRET, fetchFn: (u, i) => f.fetch(u, i) });
  const s2 = createGoogleEvents(g, new Map([['Family', CAL], ['John', 'john@example.com']]), ['Family', 'John']);
  const ref = { calendar: 'Family', uid: 'one@google.com', rid: null };
  const v = timed('2026-10-22T17:00:00.000Z', '2026-10-22T18:00:00.000Z', { calendar: 'John', title: 'Dentist 2' });
  await assert.rejects(s2.update(ref, v), { status: 502 }); // 5xx: the page offers Try again
  assert.equal(patches, 2); // the edit, then the put-back that failed
  const one = f.events.find((e) => e.id === 'one');
  assert.deepEqual([one.cal, one.summary], [CAL, 'Dentist 2']); // the put-back failed: the edit stayed on the old calendar
  f.fetch = real;
  await store.update(ref, v); // Try again
  assert.deepEqual([one.cal, one.summary, Date.parse(one.start.dateTime)], ['john@example.com', 'Dentist 2', Date.parse('2026-10-22T17:00:00Z')]);
});

test('shared copies: every copy is tried on delete; one already gone is fine (mock)', async () => {
  const cal = { events: [{ id: 'a', title: 'X', calendarName: 'Family' }, { id: 'b', title: 'X', calendarName: 'John' }] };
  const m = createMockEvents(cal, ['Family', 'John']);
  await removeCopies(m, [{ calendar: 'Family', uid: 'nope' }, { calendar: 'John', uid: 'b' }]); // a copy already gone counts as deleted
  assert.deepEqual(cal.events.map((e) => e.id), ['a']);
  await assert.rejects(removeCopies(m, [{ calendar: 'Family', uid: 'nope' }]), /no such event/); // but nothing found at all is a 404
  await assert.rejects(updateCopies(m, [{ calendar: 'Family', uid: 'a' }, { calendar: 'John', uid: 'nope' }], { calendar: 'Family', title: 'Y', allDay: true, start: '2026-10-22', end: '2026-10-23' }), /no such event/);
  assert.equal(cal.events[0].title, 'X'); // put back
});

test('shared copies: a copy whose patch errors but took effect is put back too', async () => {
  const { f } = setup();
  f.events.push({ id: 'j1', cal: 'john@example.com', iCalUID: 'one@google.com', summary: 'Dentist', start: { dateTime: '2026-10-22T15:00:00Z' }, end: { dateTime: '2026-10-22T16:00:00Z' } });
  const real = f.fetch;
  let once = true; // John's first PATCH lands, then answers 502 (a timeout after Google applied it looks the same)
  f.fetch = async (u, i) => { const r = await real(u, i); if (once && String(u).includes('john%40example.com') && i.method === 'PATCH') { once = false; return json(502, { error: { message: 'Bad Gateway' } }); } return r; };
  const g = createGcal({ clientId: 'c', clientSecret: 's', refreshToken: SECRET, fetchFn: (u, i) => f.fetch(u, i) });
  const s2 = createGoogleEvents(g, new Map([['Family', CAL], ['John', 'john@example.com']]), ['Family', 'John']);
  const refs = [{ calendar: 'Family', uid: 'one@google.com', rid: null }, { calendar: 'John', uid: 'one@google.com', rid: null }];
  await assert.rejects(updateCopies(s2, refs, timed('2026-10-22T17:00:00.000Z', '2026-10-22T18:00:00.000Z', { title: 'Dentist 2' })), /google/);
  for (const id of ['one', 'j1']) assert.equal(f.events.find((e) => e.id === id).summary, 'Dentist', id);
});

test('gcal: check() finds a failed sign-in without waiting for an edit; a later good one clears it; offline changes nothing', async () => {
  const f = fakeGoogle();
  let down = false;
  const g = createGcal({ clientId: 'c', clientSecret: 's', refreshToken: SECRET, fetchFn: (u, i) => (down ? Promise.reject(new Error('offline')) : f.fetch(u, i)) });
  assert.equal(g.signedIn(), 'unknown');
  await g.check(); assert.equal(g.signedIn(), 'ok');
  down = true; await g.check(); assert.equal(g.signedIn(), 'ok'); // unreachable is not expired
  down = false; f.grant = false; await g.check(); assert.equal(g.signedIn(), 'expired'); // check() never throws
  down = true; await g.check(); assert.equal(g.signedIn(), 'expired');
  down = false; f.grant = true; await g.check(); assert.equal(g.signedIn(), 'ok');
});

test('calls that need a token at the same moment share one token request', async () => {
  const { f, store } = setup();
  await Promise.all([store.add(timed('2026-10-22T14:00:00.000Z', '2026-10-22T14:30:00.000Z')), store.add(timed('2026-10-23T14:00:00.000Z', '2026-10-23T14:30:00.000Z'))]);
  assert.equal(f.calls.filter((c) => c === 'TOKEN').length, 1);
});

// A one-off on Family and the same event repeating on John fold into one; the one-off is the main copy, so the page sends scope null.
function mixed() {
  const t = setup(), rid = '2026-10-22T15:00:00.000Z';
  t.f.events.push({ id: 'jw', cal: 'john@example.com', iCalUID: 'jw@google.com', summary: 'Dentist', recurrence: ['RRULE:FREQ=WEEKLY'], start: { dateTime: rid }, end: { dateTime: '2026-10-22T16:00:00.000Z' } });
  const refs = [{ calendar: 'Family', uid: 'one@google.com', rid: null }, { calendar: 'John', uid: 'jw@google.com', rid }];
  const get = (id) => t.f.events.find((x) => x.id === id);
  return { ...t, refs, get, day: () => get('jw_20261022T150000Z') };
}

test('shared one-off + series: delete removes the one-off and just that day of the series', async () => {
  const { store, refs, get, day } = mixed();
  await removeCopies(store, refs, null);
  assert.deepEqual([get('one').status, day().status, get('jw').status], ['cancelled', 'cancelled', undefined]);
});

test('shared one-off + series: edit changes the one-off and just that day of the series', async () => {
  const { store, refs, get, day } = mixed();
  await updateCopies(store, refs, timed('2026-10-22T17:00:00.000Z', '2026-10-22T18:00:00.000Z', { title: 'Dentist 2' }), null);
  assert.deepEqual([get('one').summary, day().summary, get('jw').summary], ['Dentist 2', 'Dentist 2', 'Dentist']);
  assert.equal(get('jw').start.dateTime, '2026-10-22T15:00:00.000Z', 'the series is untouched');
});

test('shared one-off + series: moved to the series owner, their day is kept and changed (index.js eventsRoute)', async () => {
  const { store, refs, get, day } = mixed();
  await store.update(refs[1], timed('2026-10-22T17:00:00.000Z', '2026-10-22T18:00:00.000Z', { calendar: 'John' }), null);
  await removeCopies(store, [refs[0]], null);
  assert.deepEqual([day().summary, day().status, get('one').status], ['Haircut', undefined, 'cancelled']);
});
