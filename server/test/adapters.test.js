import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseIcs, expand, calendarSource, resetLogOnce } from '../src/adapters/calendar-ics.js';
import { normalize } from '../src/adapters/weather.js';
import { cached } from '../src/cache.js';
import { parseEnv, parseIcalUrls, parseTeams, teamFeeds, num, contact, placeName } from '../src/config.js';
import { dayStart, keyOf, addKey, wallToUtc, zoneFor, knownZone } from '../src/tz.js';
import { createData, foldShared } from '../src/data.js';
import { resetProblemLog, logProblem, logOk } from '../src/log.js';

const fixture = (n) => readFileSync(new URL(`./fixtures/${n}.ics`, import.meta.url), 'utf8');
const run = (n, from, to) => expand(parseIcs(fixture(n)), from, to, 'Family');
const starts = (evs) => evs.map((e) => e.start);

test('weekly series: EXDATE skipped, moved instance replaces its slot, cancelled event hidden', () => {
  const evs = run('recurring', '2026-09-01', '2026-09-30');
  assert.deepEqual(starts(evs), ['2026-09-01T22:30:00.000Z', '2026-09-08T22:30:00.000Z', '2026-09-22T23:30:00.000Z', '2026-09-29T22:30:00.000Z']);
  assert.equal(evs[2].title, 'Soccer practice (moved)');
  assert.equal(evs[0].location, 'Elmwood Park');
  assert.equal(run('recurring', '2026-09-15', '2026-09-15').length, 0);
  assert.ok(!run('recurring', '2026-09-10', '2026-09-10').some((e) => e.title === 'Cancelled lunch'));
});

test('a window that ends mid-series only returns what falls inside it', () => {
  assert.deepEqual(starts(run('recurring', '2026-10-06', '2026-10-06')), ['2026-10-06T22:30:00.000Z']);
});

test('all-day events keep date strings and an exclusive end; multi-day spans every day', () => {
  const evs = run('allday', '2026-10-01', '2026-10-31');
  assert.deepEqual(evs.map((e) => [e.title, e.start, e.end, e.allDay]), [['Book fair', '2026-10-07', '2026-10-08', true], ['Fall break', '2026-10-12', '2026-10-15', true]]);
  assert.equal(run('allday', '2026-10-14', '2026-10-14').length, 1);
  assert.equal(run('allday', '2026-10-15', '2026-10-15').length, 0); // exclusive end
});

test('DST: a weekly 8 AM event moves from 13:00Z to 14:00Z after fall back; overnight event keeps its real length', () => {
  const evs = run('dst', '2026-10-30', '2026-11-13');
  const standup = evs.filter((e) => e.title === 'Friday standup');
  assert.deepEqual(starts(standup), ['2026-10-30T13:00:00.000Z', '2026-11-06T14:00:00.000Z', '2026-11-13T14:00:00.000Z']);
  const [sleepover] = run('dst', '2026-11-01', '2026-11-01'); // found from the day it ends on
  assert.equal(sleepover.title, 'Halloween sleepover');
  assert.equal(sleepover.start, '2026-11-01T04:00:00.000Z');
  assert.equal(sleepover.end, '2026-11-01T09:00:00.000Z');
  assert.equal((Date.parse(sleepover.end) - Date.parse(sleepover.start)) / 3600e3, 5);
});

test('other time zones and UTC convert correctly; description becomes notes', () => {
  const evs = run('zones', '2026-10-22', '2026-10-23');
  assert.deepEqual(evs.map((e) => [e.title, e.start]), [['Call with Grandpa', '2026-10-22T16:00:00.000Z'], ['UTC event', '2026-10-23T18:00:00.000Z']]);
  assert.equal(evs[0].notes, 'Bring the photo album.');
  assert.equal(evs[1].notes, undefined);
});

test('calendarSource: fetches once, serves the last good copy when the feed later fails, never leaks the URL', async () => {
  const real = globalThis.fetch;
  let fail = false, calls = 0;
  globalThis.fetch = async () => { calls++; if (fail) throw new Error('boom https://secret.example/private-abc'); return new Response(fixture('allday')); };
  try {
    const src = calendarSource({ name: 'Family', url: 'https://secret.example/private-abc' });
    const first = await src('2026-10-01', '2026-10-31');
    assert.equal(first.events.length, 2);
    assert.equal(first.stale, false);
    await src('2026-10-01', '2026-10-31');
    assert.equal(calls, 1); // cached
    const bad = calendarSource({ name: 'X', url: 'https://secret.example/private-abc' });
    fail = true;
    await assert.rejects(bad('2026-10-01', '2026-10-31'), (e) => !e.message.includes('secret.example'));
  } finally { globalThis.fetch = real; }
});

test('calendarSource: a one-day ask gives that day only, out of one read of its week', async () => {
  const real = globalThis.fetch;
  const text = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\n' + [
    ['trip', 'DTSTART;VALUE=DATE:20261004', 'DTEND;VALUE=DATE:20261011'], // all of Sunday the 4th to Saturday the 10th
    ['late', 'DTSTART:20261007T040000Z', 'DTEND:20261007T060000Z'], // Tuesday 11 PM to Wednesday 1 AM in Chicago
    ['evening', 'DTSTART:20261008T030000Z', 'DTEND:20261008T050000Z'], // ends at Thursday 00:00: Wednesday only
    ['midnight', 'DTSTART:20261008T050000Z', 'DTEND:20261008T050000Z'], // zero length, Thursday 00:00
  ].map(([uid, a, b]) => `BEGIN:VEVENT\r\nUID:${uid}\r\nSUMMARY:${uid}\r\n${a}\r\n${b}\r\nEND:VEVENT\r\n`).join('') + 'END:VCALENDAR';
  globalThis.fetch = async () => new Response(text);
  try {
    const src = calendarSource({ name: 'F', url: 'https://x.test/a.ics' });
    const days = [];
    for (let d = '2026-10-04'; d <= '2026-10-10'; d = addKey(d, 1)) days.push((await src(d, d)).events);
    assert.deepEqual(days.map((evs) => evs.map((e) => e.title).join()), ['trip', 'trip', 'trip,late', 'trip,late,evening', 'trip,midnight', 'trip', 'trip']);
    const { stale, partial } = await src('2026-10-04', '2026-10-04');
    assert.deepEqual([stale, partial], [false, false]); // the flags come through
    assert.equal(days[0][0], days[6][0]); // the same object: both days came from one expansion
  } finally { globalThis.fetch = real; }
});

test('calendarSource: an HTML page (wrong link) gives a clear error, not a parser crash', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response('<!doctype html><html></html>');
  try {
    await assert.rejects(calendarSource({ name: 'Family', url: 'https://x.test/a' })('2026-10-01', '2026-10-31'), /did not return iCal data/);
  } finally { globalThis.fetch = real; }
});

test('cached: concurrent callers share one fetch; a down upstream is not hammered even with no good value yet; reset() discards a fetch that was already running', async () => {
  let n = 0;
  const slow = cached(1000, async () => { n++; await new Promise((r) => setTimeout(r, 20)); return 'v'; });
  await Promise.all([slow(), slow(), slow(), slow(), slow()]);
  assert.equal(n, 1);
  let m = 0;
  const down = cached(1000, async () => { m++; throw new Error('down'); });
  for (let i = 0; i < 5; i++) await assert.rejects(down(), /down/);
  assert.equal(m, 1); // backoff applies even before the first success
  let version = 'before-write', calls = 0;
  const c = cached(1000, async () => { calls++; const v = version; await new Promise((r) => setTimeout(r, 30)); return v; });
  const running = c(); // starts reading the pre-write value
  version = 'after-write';
  c.reset(); // a write happened meanwhile
  assert.equal((await running).value, 'before-write');
  assert.equal((await c()).value, 'after-write'); // the old result was not cached
  assert.equal(calls, 2);
});

test('cached: a fetcher that throws synchronously does not wedge the cache', async () => {
  let calls = 0;
  const c = cached(1000, () => { calls++; if (calls === 1) throw new Error('sync boom'); return 'fine'; });
  await assert.rejects(c(), /sync boom/);
  c.reset(); // a write happened: try again right away
  assert.equal((await c()).value, 'fine');
});

test('cached: serves stale on upstream failure and does not retry right away', async () => {
  let n = 0, fail = false;
  const get = cached(1, async () => { n++; if (fail) throw new Error('down'); return 'good'; });
  { const r = await get(); assert.equal(r.value, 'good'); assert.equal(r.stale, false); }
  await new Promise((r) => setTimeout(r, 5));
  fail = true;
  { const r = await get(); assert.equal(r.value, 'good'); assert.equal(r.stale, false); } // served at once; the refresh runs behind it
  await new Promise((r) => setTimeout(r, 5));
  { const r = await get(); assert.equal(r.value, 'good'); assert.equal(r.stale, true); }
  { const r = await get(); assert.equal(r.value, 'good'); assert.equal(r.stale, true); }
  assert.equal(n, 2); // second stale read did not call upstream again
  const never = cached(1, async () => { throw new Error('down'); });
  await assert.rejects(never(), /down/);
});

test('cached: after reset() and a failed refetch, the stale copy still says when it was really fetched', async () => {
  let fail = false;
  const get = cached(60_000, async () => { if (fail) throw new Error('down'); return 'good'; });
  const first = await get();
  assert.ok(first.at > 0);
  fail = true;
  get.reset();
  const r = await get();
  assert.equal(r.stale, true);
  assert.equal(r.at, first.at);
  assert.equal((await get()).at, first.at); // and during the retry backoff
});

test('cached: an expired value is served at once while one background refresh runs', async () => {
  let n = 0, release;
  const get = cached(1, () => { n++; return n === 1 ? 'v1' : new Promise((r) => { release = () => r('v2'); }); });
  assert.equal((await get()).value, 'v1');
  await new Promise((r) => setTimeout(r, 5));
  const a = await get(), b = await get(); // the refresh is still pending: neither waits
  assert.deepEqual([a.value, a.stale, b.value, n], ['v1', false, 'v1', 2]);
  release(); await new Promise((r) => setTimeout(r, 1));
  assert.equal((await get()).value, 'v2');
});

test('cached: stays stale on every read while the upstream is down, across retry backoffs, until a fetch succeeds', async () => {
  const realNow = Date.now; let t = realNow.call(Date), fail = false, n = 0;
  Date.now = () => t;
  try {
    const get = cached(1000, async () => { n++; if (fail) throw new Error('down'); return 'good'; });
    assert.equal((await get()).stale, false);
    fail = true; t += 2000;
    assert.equal((await get()).stale, false); // first read after expiry: outcome not known yet
    const seen = [];
    for (let i = 0; i < 30; i++) { t += 5000; await new Promise((r) => setImmediate(r)); seen.push((await get()).stale); } // 150 s: five backoff windows
    assert.deepEqual(seen, Array(30).fill(true));
    assert.ok(n >= 5, `retries happened (${n})`);
    fail = false; t += 31_000;
    await get(); await new Promise((r) => setImmediate(r)); // retry window open: this read starts the refresh that now succeeds
    const r = await get();
    assert.deepEqual([r.value, r.stale], ['good', false]);
  } finally { Date.now = realNow; }
});

test('cached: after reset() a read waits for fresh data, never the pre-reset value', async () => {
  let v = 'old', release;
  const get = cached(60_000, () => new Promise((r) => { const x = v; release = () => r(x); setTimeout(release, 10); }));
  assert.equal((await get()).value, 'old');
  v = 'new'; get.reset();
  assert.equal((await get()).value, 'new');
  get.reset(); // a second reader while the refetch is in flight also waits
  const p1 = get(), p2 = get();
  assert.deepEqual([(await p1).value, (await p2).value], ['new', 'new']);
});

test('cached: a failure of a fetch started before reset() does not start a backoff', async () => {
  let n = 0, rejectFirst;
  const get = cached(1000, () => { n++; return n === 1 ? new Promise((_, rej) => { rejectFirst = rej; }) : Promise.resolve('ok'); });
  const first = get().catch((e) => e);
  get.reset();
  rejectFirst(new Error('late'));
  await first;
  assert.equal((await get()).value, 'ok'); // would reject with 'late' (30 s backoff) before the fix
  assert.equal(n, 2);
});

test('cached: the fresh reply and the stored copy carry the same fetch time even if the clock ticks between reads', async () => {
  const real = Date.now; let t = 1000;
  Date.now = () => t++; // every read differs, as two reads straddling a millisecond would
  try {
    const get = cached(60_000, async () => 'good');
    const first = await get();
    assert.equal((await get()).at, first.at);
  } finally { Date.now = real; }
});

test('weather: Open-Meteo response maps to the contract', () => {
  const hours = Array.from({ length: 24 }, (_, i) => `2026-10-21T${String(i).padStart(2, '0')}:00`);
  const w = normalize({
    current: { time: '2026-10-21T07:15', temperature_2m: 52.4, weather_code: 0 },
    hourly: { time: hours, temperature_2m: hours.map((_, i) => 40 + i), weather_code: hours.map(() => 3) },
    daily: {
      time: ['2026-10-21', '2026-10-22'], weather_code: [0, 61], temperature_2m_max: [68.2, 58.6], temperature_2m_min: [47.4, 44],
      precipitation_probability_max: [10, null], sunrise: ['2026-10-21T07:30', '2026-10-22T07:31'], sunset: ['2026-10-21T18:15', '2026-10-22T18:14'],
    },
  });
  assert.deepEqual(w.current, { temp: 52, code: 0 });
  assert.deepEqual(w.daily[1], { date: '2026-10-22', code: 61, hi: 59, lo: 44, precipChance: null, sunrise: '2026-10-22T07:31', sunset: '2026-10-22T18:14' });
  assert.equal(w.hourly[0].time, '2026-10-21T07:00');
  assert.equal(w.hourly[1].time, '2026-10-21T09:00'); // every second hour
  assert.equal(w.hourly.length, 9); // 07:00..23:00 is all that's left of this one-day fixture; real data has days of hours, capped at 12
  assert.throws(() => normalize({ current: {}, daily: {} }), /unexpected/);
});

test('floating times and unknown zone names are read in their own zone (or Chicago), never the server\'s zone', () => {
  // These expectations hold whatever TZ the server runs in; `npm test` also runs this file under TZ=Asia/Tokyo.
  const evs = run('tz-unknown', '2026-10-22', '2026-10-22');
  const at = (title) => evs.find((e) => e.title === title).start;
  assert.equal(at('Floating 10am'), '2026-10-22T15:00:00.000Z'); // Chicago, CDT
  assert.equal(at('Windows Central 11am'), '2026-10-22T16:00:00.000Z');
  assert.equal(at('New York noon, no VTIMEZONE'), '2026-10-22T16:00:00.000Z'); // IANA name without a VTIMEZONE block
  assert.equal(at('Windows Eastern 1pm'), '2026-10-22T17:00:00.000Z');
  const weekly = run('tz-unknown', '2026-10-30', '2026-11-13').filter((e) => e.title === 'Floating weekly 8am').map((e) => e.start);
  assert.deepEqual(weekly, ['2026-10-30T13:00:00.000Z', '2026-11-06T14:00:00.000Z', '2026-11-13T14:00:00.000Z']); // DST applied to wall-clock series
  assert.equal(new Date(wallToUtc(2026, 11, 1, 1, 30, 0, 'America/Chicago')).toISOString().slice(0, 13), '2026-11-01T06'); // ambiguous hour: resolves, does not throw
  assert.equal(new Date(wallToUtc(2027, 3, 14, 2, 30, 0, 'America/Chicago')).toISOString(), '2027-03-14T08:30:00.000Z'); // skipped hour: 3:30 AM CDT, as Google shows
  assert.equal(new Date(wallToUtc(2027, 3, 14, 1, 59, 0, 'America/Chicago')).toISOString(), '2027-03-14T07:59:00.000Z'); // just before: CST
  assert.equal(new Date(wallToUtc(2027, 3, 14, 3, 0, 0, 'America/Chicago')).toISOString(), '2027-03-14T08:00:00.000Z'); // just after: CDT
  const iso = (...a) => new Date(wallToUtc(...a)).toISOString().slice(0, 16);
  assert.equal(iso(2027, 3, 28, 1, 30, 0, 'Europe/London'), '2027-03-28T01:30'); // east of UTC: gap 1-2 AM -> 2:30 BST
  assert.equal(iso(2026, 10, 25, 1, 0, 0, 'Europe/London'), '2026-10-25T00:00'); // repeated hour: the first (BST) one
  assert.equal(iso(2026, 10, 4, 2, 30, 0, 'Australia/Sydney'), '2026-10-03T16:30'); // southern spring gap -> 3:30 AEDT
  assert.equal(iso(2027, 4, 4, 2, 30, 0, 'Australia/Sydney'), '2027-04-03T15:30'); // southern fall-back: first (AEDT)
  assert.equal(iso(2027, 10, 3, 2, 15, 0, 'Australia/Lord_Howe'), '2027-10-02T15:45'); // a 30-minute change
  assert.equal(iso(2026, 9, 6, 0, 30, 0, 'America/Santiago'), '2026-09-06T04:30'); // a gap at midnight
});

test('a cancelled single instance of a series is hidden; the rest of the series stays', () => {
  const titles = (from, to) => run('edge', from, to).filter((e) => e.title.startsWith('Weekly dinner')).map((e) => e.start.slice(0, 10) + ' ' + e.title);
  assert.deepEqual(titles('2026-11-04', '2026-11-04'), ['2026-11-05 Weekly dinner']); // 18:00 CST is 00:00Z the next day
  assert.deepEqual(titles('2026-11-11', '2026-11-11'), []);
  assert.deepEqual(titles('2026-11-18', '2026-11-18'), ['2026-11-19 Weekly dinner']); // 18:00 CST on the 18th is 00:00Z on the 19th
});

test('a daily series from 2012 still shows today (no occurrence cap from the start date); an ended series does not', () => {
  const evs = run('edge', '2026-11-19', '2026-11-22');
  assert.equal(evs.filter((e) => e.title === 'Daily since 2012').length, 4);
  assert.equal(evs.filter((e) => e.title === 'Ended in 2015').length, 0);
  assert.ok(evs.some((e) => e.title === 'Daily since 2012' && e.start === '2026-11-19T13:00:00.000Z')); // 07:00 CST
});

test('a moved instance belongs only to its own series, even when another series has an occurrence at the same time', () => {
  const evs = run('uid-isolation', '2026-11-02', '2026-11-02');
  assert.deepEqual(evs.map((e) => [e.title, e.start]).sort(), [['Series A (moved later)', '2026-11-02T19:00:00.000Z'], ['Series B', '2026-11-02T15:00:00.000Z']]);
  assert.equal(run('uid-isolation', '2026-10-26', '2026-11-23').filter((e) => e.title === 'Series B').length, 4); // untouched
  assert.equal(run('uid-isolation', '2026-10-26', '2026-11-23').filter((e) => e.title.startsWith('Series A')).length, 4);
});

test('two events that share a UID are both kept', () => {
  const t = run('edge', '2026-11-20', '2026-11-20').map((e) => e.title);
  assert.ok(t.includes('First copy') && t.includes('Second copy'));
});

test('an instance moved in from a slot far outside the window is found', () => {
  const evs = run('edge', '2026-11-19', '2026-11-22').filter((e) => e.title.startsWith('Far move'));
  assert.deepEqual(evs.map((e) => e.title), ['Far move (pulled in from January)']);
  assert.equal(run('edge', '2026-12-30', '2026-12-30').filter((e) => e.title === 'Far move series').length, 1);
  assert.equal(run('edge', '2027-01-06', '2027-01-06').filter((e) => e.title.startsWith('Far move')).length, 0); // its January slot is now empty
});

test('expanding a big feed is quick and repeated windows are served from memory', async () => {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0'];
  for (let i = 0; i < 400; i++) lines.push('BEGIN:VEVENT', `UID:e${i}@t`, 'DTSTAMP:20260101T000000Z', `DTSTART:2026${String(1 + (i % 12)).padStart(2, '0')}15T100000Z`, `DTEND:2026${String(1 + (i % 12)).padStart(2, '0')}15T110000Z`, `SUMMARY:E${i}`, 'END:VEVENT');
  for (let i = 0; i < 3; i++) lines.push('BEGIN:VEVENT', `UID:d${i}@t`, 'DTSTAMP:20130101T000000Z', 'DTSTART:20130101T120000Z', 'DTEND:20130101T123000Z', 'RRULE:FREQ=DAILY', `SUMMARY:Daily ${i}`, 'END:VEVENT');
  lines.push('END:VCALENDAR');
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response(lines.join('\n')); };
  try {
    const src = calendarSource({ name: 'Big', url: 'https://x.test/big.ics' });
    const t0 = Date.now();
    const first = await src('2026-11-19', '2026-11-25');
    const cold = Date.now() - t0;
    assert.equal(first.events.filter((e) => e.title.startsWith('Daily')).length, 21); // 3 series x 7 days
    assert.ok(cold < 5000, `first expansion took ${cold} ms`);
    const again = await src('2026-11-19', '2026-11-25');
    assert.strictEqual(again.events, first.events); // same array: served from memory
    assert.equal(calls, 1);
  } finally { globalThis.fetch = real; }
});

test('calendarSource: a feed larger than the cap is refused while streaming', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response('BEGIN:VCALENDAR\n' + 'x'.repeat(5000));
  try {
    await assert.rejects(calendarSource({ name: 'Big', url: 'https://x.test/a', maxBytes: 1000 })('2026-10-01', '2026-10-02'), /too large/);
  } finally { globalThis.fetch = real; }
});

test('stale data carries the time it was really fetched', async () => {
  const real = globalThis.fetch; let fail = false;
  globalThis.fetch = async () => { if (fail) throw new Error('down'); return new Response(fixture('allday')); };
  try {
    const src = calendarSource({ name: 'F', url: 'https://x.test/a.ics', maxBytes: 5_000_000 });
    const t0 = Date.now();
    const fresh = await src('2026-10-01', '2026-10-31');
    assert.ok(fresh.at >= t0 && fresh.at <= Date.now());
    const c = cached(1, async () => { if (fail) throw new Error('down'); return 'v'; });
    const first = await c();
    await new Promise((r) => setTimeout(r, 5));
    fail = true;
    await c(); // served at once; its background refresh fails
    await new Promise((r) => setTimeout(r, 5));
    const stale = await c();
    assert.equal(stale.stale, true);
    assert.equal(stale.at, first.at); // the age of the data, not of the failed attempt
    assert.equal((await c()).stale, true);
  } finally { globalThis.fetch = real; }
});

test('data: one calendar failing keeps the others and marks the result stale; weather that never loads is an empty, stale placeholder', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('open-meteo')) throw new Error('offline');
    if (String(url).includes('bad')) throw new Error('boom');
    return new Response(fixture('allday'));
  };
  try {
    const cfg = { weatherLive: true, lat: 41, lon: -96, ical: [{ name: 'Good', url: 'https://x.test/good.ics' }, { name: 'Bad', url: 'https://x.test/bad.ics' }] };
    const data = createData(cfg, { weather: { sample: true }, calendar: { events: [] } });
    const w = await data.weather();
    assert.equal(w.stale, true);
    assert.equal(w.value.daily.length, 0);
    assert.equal(w.value.current.temp, null);
    assert.equal(data.status.weather, 'down');
    const c = await data.events('2026-10-01', '2026-10-31');
    assert.equal(c.stale, true);
    assert.deepEqual(c.value.map((e) => e.calendarName), ['Good', 'Good']);
    assert.equal(c.down, false, 'one calendar answered: not "not loading"');
    assert.equal(c.missing, true, 'but its events are not all there');
    assert.equal(data.status.calendar, 'stale');
  } finally { globalThis.fetch = real; }
});

test('a repeating failure is logged once, briefly (not on every poll)', async () => {
  const real = globalThis.fetch, quiet = console.error, seen = [];
  console.error = (...m) => seen.push(m.join(' '));
  resetProblemLog();
  globalThis.fetch = async () => { throw new Error('boom ' + 'x'.repeat(5000)); };
  try {
    const data = createData({ weatherLive: false, ical: [{ name: 'Fam', url: 'https://x.test/a.ics' }] }, { weather: {}, calendar: { events: [] } });
    let c;
    for (let i = 0; i < 6; i++) c = await data.events('2026-10-01', '2026-10-31');
    assert.equal(c.down, true); // no calendar answered
    assert.equal(c.at, null); // and none ever did: no "since"
    assert.equal(seen.length, 1);
    assert.ok(seen[0].length < 220);
  } finally { globalThis.fetch = real; console.error = quiet; }
});

test('a source that comes back is logged once as ok again; one that never failed logs nothing', async () => {
  const real = globalThis.fetch, quiet = console.error, seen = [];
  console.error = (...m) => seen.push(m.join(' '));
  resetProblemLog();
  let down = true;
  globalThis.fetch = async (url) => { if (down && String(url).includes('a.ics')) throw new Error('boom'); return new Response(fixture('allday')); };
  try {
    const data = createData({ weatherLive: false, ical: [{ name: 'Fam', url: 'https://x.test/a.ics' }, { name: 'Other', url: 'https://x.test/b.ics' }] }, { weather: {}, calendar: { events: [] } });
    await data.events('2026-10-01', '2026-10-31');
    down = false;
    for (let i = 0; i < 3; i++) { data.refresh(); await data.events('2026-10-01', '2026-10-31'); }
    assert.deepEqual(seen, ['calendar Fam: calendar fetch failed', 'calendar Fam: ok again']);
    // flapping within the hour (one window failing while another succeeds): the problem and its ok line are not repeated every poll
    for (let i = 0; i < 3; i++) { logProblem('calendar Fam', new Error('calendar fetch failed')); logOk('calendar Fam'); }
    assert.deepEqual(seen, ['calendar Fam: calendar fetch failed', 'calendar Fam: ok again']);
  } finally { globalThis.fetch = real; console.error = quiet; }
});

test('weather: an oversized response is refused and an unknown rain chance stays unknown', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response('x'.repeat(1_100_000));
  try {
    const { fetchWeather } = await import('../src/adapters/weather.js');
    await assert.rejects(fetchWeather({ lat: 1, lon: 2 }), /too large/);
  } finally { globalThis.fetch = real; }
  const w = normalize({
    current: { time: '2026-10-21T07:15', temperature_2m: 50, weather_code: 0 },
    hourly: { time: ['2026-10-21T07:00'], temperature_2m: [50], weather_code: [0] },
    daily: { time: ['2026-10-21'], weather_code: [0], temperature_2m_max: [60], temperature_2m_min: [40], precipitation_probability_max: [null], sunrise: ['2026-10-21T07:30'], sunset: ['2026-10-21T18:15'] },
  });
  assert.equal(w.daily[0].precipChance, null);
});

test('weather: a missing temperature stays missing instead of becoming 0 degrees', () => {
  const w = normalize({
    current: { time: '2026-10-21T07:15', temperature_2m: null, weather_code: 0 },
    hourly: { time: ['2026-10-21T07:00', '2026-10-21T08:00'], temperature_2m: [null, 50], weather_code: [0, 0] },
    daily: { time: ['2026-10-21'], weather_code: [0], temperature_2m_max: [null], temperature_2m_min: [40.4], precipitation_probability_max: [0], sunrise: ['2026-10-21T07:30'], sunset: ['2026-10-21T18:15'] },
  });
  assert.equal(w.current.temp, null);
  assert.equal(w.daily[0].hi, null);
  assert.equal(w.daily[0].lo, 40);
  assert.equal(w.hourly[0].temp, null);
});

test('one unreadable event never takes the rest of the calendar with it (bad date, bad rule, no start, garbage line)', () => {
  const quiet = console.warn; const seen = [];
  console.warn = (m) => seen.push(m);
  try {
    const evs = run('malformed', '2026-11-19', '2026-11-22');
    assert.deepEqual(evs.map((e) => e.title).sort(), ['Good one', 'Good two']);
    assert.ok(seen.length > 0 && seen.every((m) => m.length <= 200)); // problems are reported, briefly, by UID
  } finally { console.warn = quiet; }
});

test('an unreadable time zone block costs only itself, and a file with no readable events never recurses forever', () => {
  const quiet = console.warn; console.warn = () => {};
  const badTz = 'BEGIN:VTIMEZONE\nTZID:Broken/Zone\nTHIS LINE HAS NO COLON\nEND:VTIMEZONE';
  const ev = (uid, line = '') => ['BEGIN:VEVENT', `UID:${uid}`, 'DTSTAMP:20260801T000000Z', 'DTSTART:20261120T150000Z', 'DTEND:20261120T160000Z', line, `SUMMARY:${uid}`, 'END:VEVENT'].filter(Boolean).join('\n');
  const cal = (...parts) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...parts, 'END:VCALENDAR'].join('\n');
  try {
    const evs = expand(parseIcs(cal(badTz, ev('good'), ev('bad', 'GARBAGE LINE'))), '2026-11-20', '2026-11-20', 'X');
    assert.deepEqual(evs.map((e) => e.title), ['good']);
    assert.deepEqual(parseIcs(cal(badTz)), []); // used to overflow the stack
  } finally { console.warn = quiet; }
});

test('an unreadable event in the middle of a feed leaves both neighbours, and an empty calendar is just empty', () => {
  const quiet = console.warn; console.warn = () => {};
  const ev = (uid, line = '') => ['BEGIN:VEVENT', `UID:${uid}`, 'DTSTAMP:20260801T000000Z', 'DTSTART:20261120T150000Z', 'DTEND:20261120T160000Z', line, `SUMMARY:${uid}`, 'END:VEVENT'].filter(Boolean).join('\n');
  const cal = (...parts) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...parts, 'END:VCALENDAR'].join('\n');
  try {
    const evs = expand(parseIcs(cal(ev('first'), ev('bad', 'GARBAGE LINE'), ev('last'))), '2026-11-20', '2026-11-20', 'X');
    assert.deepEqual(evs.map((e) => e.title).sort(), ['first', 'last']);
    assert.deepEqual(parseIcs(cal()), []);
  } finally { console.warn = quiet; }
});

test('a UTF-8 byte-order mark, CRLF line endings and folded lines are all read correctly', async () => {
  const base = fixture('allday');
  const crlf = base.replace(/\n/g, '\r\n').replace('SUMMARY:Book fair', 'SUMMARY:Book fair with a very long title\r\n  that continues on the next line');
  const withBom = '\uFEFF' + crlf;
  assert.deepEqual(expand(parseIcs(withBom), '2026-10-07', '2026-10-07', 'X').map((e) => e.title), ['Book fair with a very long title that continues on the next line']);
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(withBom); // the same file served by a server that adds a BOM
  try {
    const r = await calendarSource({ name: 'F', url: 'https://x.test/a.ics' })('2026-10-07', '2026-10-14');
    assert.equal(r.events.length, 2);
  } finally { globalThis.fetch = real; }
});

test('"this and all future" edits apply to every occurrence they cover, not just the first', () => {
  const evs = run('range', '2026-11-19', '2026-11-26').filter((e) => e.title.startsWith('Standup'));
  assert.deepEqual(evs.map((e) => e.title), ['Standup', 'Standup', 'Standup (later)', 'Standup (later)', 'Standup (later)']); // Nov 20, 21, then 22, 23, 24
  assert.deepEqual(evs.map((e) => e.start.slice(0, 10)), ['2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24']);
});

test('bad data is bounded: an end before the start is repaired and a runaway rule cannot flood the response', () => {
  const quiet = console.warn; const seen = [];
  console.warn = (m) => seen.push(m);
  resetLogOnce();
  try {
    const evs = run('range', '2026-11-20', '2026-11-21');
    const back = evs.find((e) => e.title === 'Ends before it starts');
    assert.equal(back.end, back.start);
    const backAll = evs.find((e) => e.title === 'All-day ends before it starts');
    assert.equal(backAll.end, '2026-11-22');
    assert.ok(evs.filter((e) => e.title === 'Runaway rule').length <= 1000);
    assert.ok(seen.some((m) => /more than 1000 events/.test(m)));
    const before = seen.length;
    run('range', '2026-11-20', '2026-11-21'); // the same problem again is not announced again
    assert.equal(seen.length, before);
  } finally { console.warn = quiet; }
});

test('very long titles and locations are cut', () => {
  const big = 'x'.repeat(5000);
  const text = `BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:l@t\nDTSTAMP:20260101T000000Z\nDTSTART:20261120T150000Z\nDTEND:20261120T160000Z\nSUMMARY:${big}\nLOCATION:${big}\nEND:VEVENT\nEND:VCALENDAR`;
  const [e] = expand(parseIcs(text), '2026-11-20', '2026-11-20', 'X');
  assert.ok(e.title.length <= 200 && e.location.length <= 200);
});

test('config: a URL\'s own "=" is not taken for the name separator, and errors never echo the value (it is a credential)', () => {
  const secret = 'https://calendar.google.com/calendar/ical/x%40y.com/private-FAKETOKEN123/basic.ics?cid=1';
  assert.deepEqual(parseIcalUrls(secret), [{ name: 'Calendar', url: secret }]);
  assert.deepEqual(parseIcalUrls('Family=' + secret), [{ name: 'Family', url: secret }]);
  assert.deepEqual(parseIcalUrls('"Family=' + secret + '"'), [{ name: 'Family', url: secret }]); // quoted .env value
  assert.deepEqual(parseIcalUrls(secret + ',' + secret).map((c) => c.name), ['Calendar', 'Calendar 2']); // unnamed entries stay apart
  assert.throws(() => parseIcalUrls('Family=' + secret + ',"family"=' + secret), (e) => /entry 2 repeats the name "family"/.test(e.message) && !/FAKETOKEN|google/.test(e.message));
  for (const bad of [secret.replace('https', 'http'), 'Family=ftp://x/private-FAKETOKEN123', 'private-FAKETOKEN123']) {
    assert.throws(() => parseIcalUrls(bad), (e) => /entry 1 is not a valid https URL/.test(e.message) && !/FAKETOKEN|google|ftp/.test(e.message));
  }
});

test('config: NWS_CONTACT is optional, trimmed, and refused if it could break the header', () => {
  assert.equal(contact(undefined), null);
  assert.equal(contact('  '), null);
  assert.equal(contact(' me@example.com '), 'me@example.com');
  assert.throws(() => contact('me@example.com\r\nX-Evil: 1'), /Bad NWS_CONTACT/);
  assert.throws(() => contact('x'.repeat(101)), /Bad NWS_CONTACT/);
});

test('config: PLACE is optional, trimmed, and refused if it has line breaks or runs long', () => {
  assert.equal(placeName(undefined), undefined);
  assert.equal(placeName('  '), undefined);
  assert.equal(placeName(' Springfield, ST '), 'Springfield, ST');
  assert.equal(placeName('Saint-Étienne'), 'Saint-Étienne');
  assert.throws(() => placeName('A\nB'), /Bad PLACE/);
  assert.throws(() => placeName('x'.repeat(61)), /Bad PLACE/);
  assert.throws(() => placeName('Town\u202Eevil'), /Bad PLACE/);
  assert.throws(() => placeName('A\u2028B'), /Bad PLACE/); // bidi and zero-width controls could garble the header
});

test('config: ICAL_URLS parsing', () => {
  assert.deepEqual(parseIcalUrls('Family=https://x.test/a.ics?k=1, Partner=webcal://y.test/b.ics'), [{ name: 'Family', url: 'https://x.test/a.ics?k=1' }, { name: 'Partner', url: 'https://y.test/b.ics' }]);
  assert.deepEqual(parseIcalUrls(''), []);
  assert.throws(() => parseIcalUrls('Bad=http://x.test/a.ics'), /not a valid https URL/);
});

test('tz: Chicago midnight across DST changes', () => {
  assert.equal(new Date(dayStart('2026-11-01')).toISOString(), '2026-11-01T05:00:00.000Z'); // CDT
  assert.equal(new Date(dayStart('2026-11-02')).toISOString(), '2026-11-02T06:00:00.000Z'); // CST
  assert.equal(new Date(dayStart('2026-03-08')).toISOString(), '2026-03-08T06:00:00.000Z');
  assert.equal(new Date(dayStart('2026-03-09')).toISOString(), '2026-03-09T05:00:00.000Z');
  assert.equal(keyOf(Date.parse('2026-10-22T04:30:00Z')), '2026-10-21');
  assert.equal(addKey('2026-10-31', 1), '2026-11-01');
});

// Team schedule feeds: a named ICAL_URLS entry (e.g. Huskers=...) linked to a team by the display profile's "teams".
const C = { light: '#123456', dark: '#ABCDEF' };
const profile = (teams) => ({ accent: C, gameDay: { husker: C, packer: C }, teams });
const HP = [{ id: 'packer', calendar: 'Packers', priority: 2, sport: '🏈' }, { id: 'husker', calendar: 'Huskers', priority: 1 }];

test('teams: events from a team feed get the team id and rank (name matched case-insensitively), other feeds get none', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => new Response(fixture(String(url).includes('team') ? 'team' : 'allday'));
  try {
    const cfg = { weatherLive: false, teams: teamFeeds({ fridge: profile([{ ...HP[1], priority: 7, sport: '🏀' }]) }), ical: [{ name: 'HUSKERS', url: 'https://x.test/team.ics' }, { name: 'Family', url: 'https://x.test/family.ics' }] };
    const data = createData(cfg, { weather: {}, calendar: { events: [] } });
    const evs = (await data.events('2026-10-01', '2026-11-30')).value;
    assert.deepEqual(evs.map((e) => [e.title, e.team]), [
      ['Book fair', undefined], ['Fall break', undefined], ['Nebraska at Iowa (time TBA)', 'husker'], ['(No title)', 'husker'], ['Nebraska vs Colorado', 'husker'],
    ]); // the cancelled game is hidden; an untitled one still counts
    assert.ok(evs.filter((e) => e.calendarName === 'Family').every((e) => !('team' in e) && !('teamRank' in e)));
    assert.ok(evs.filter((e) => e.team).every((e) => e.teamRank === 7)); // the page picks a day's colors by this
    assert.ok(evs.filter((e) => e.team).every((e) => e.sport === '🏀')); // and leads its tag with this
    // a 7:30 pm Chicago kickoff is the next day in UTC but stays on its local date
    const night = evs.find((e) => e.title === 'Nebraska vs Colorado');
    assert.equal(night.start, '2026-11-29T01:30:00.000Z');
    assert.equal(keyOf(Date.parse(night.start)), '2026-11-28');
    assert.ok((await data.events('2026-11-28', '2026-11-28')).value.some((e) => e.title === 'Nebraska vs Colorado'));
  } finally { globalThis.fetch = real; }
});

test('teams: sorted by priority; no teams is an empty list', () => {
  assert.deepEqual(parseTeams(profile(HP), 'fridge').map((t) => t.id), ['husker', 'packer']);
  assert.deepEqual(parseTeams({}, 'fridge'), []);
  assert.deepEqual([...teamFeeds({ a: profile(HP), b: profile([HP[1]]) })], [['huskers', { id: 'husker', priority: 1 }], ['packers', { id: 'packer', priority: 2, sport: '🏈' }]]);
});

test('teams: a bad list is refused with a message that names the field, never the value', () => {
  const url = 'https://calendar.example/private-secret/basic.ics';
  const cases = [
    [{ teams: {} }, /teams must be a list/],
    [profile([{ id: 'husker', calendar: url, priority: 1 }]), /teams\[0\]\.calendar/],
    [profile([{ id: 'husker', calendar: 'Huskers', priority: '1' }]), /teams\[0\]\.priority/],
    [profile([{ id: 'husker', calendar: 'Huskers', priority: 1, sport: 5 }]), /teams\[0\]\.sport/],
    [profile([{ id: 'hawkeye', calendar: 'Hawks', priority: 1 }]), /teams\[0\]\.id must be one of the gameDay keys/],
    [profile([{ id: 'husker', calendar: 'Huskers', priority: 1, url }]), /teams\[0\] must be/],
    [profile(['husker']), /teams\[0\] must be/],
    [profile([HP[1], { id: 'packer', calendar: 'huskers ', priority: 3 }]), /teams\[1\]\.calendar repeats/],
    [profile([HP[1], { id: 'packer', calendar: 'Packers', priority: 1 }]), /teams\[1\]\.priority repeats/],
  ];
  for (const [p, re] of cases) assert.throws(() => parseTeams(p, 'fridge'), (e) => re.test(e.message) && !/https|secret|example/.test(e.message), re.source);
  assert.throws(() => teamFeeds({ a: profile([HP[1]]), b: profile([{ id: 'packer', calendar: 'Huskers', priority: 1 }]) }), /two different teams/);
});

test('an event UID that names an inherited object key still pairs a moved instance with its series', () => {
  for (const uid of ['constructor', '__proto__', 'toString']) {
    const ev = (...lines) => ['BEGIN:VEVENT', `UID:${uid}`, 'DTSTAMP:20260801T000000Z', ...lines, `SUMMARY:${uid}`, 'END:VEVENT'];
    const text = ['BEGIN:VCALENDAR', 'VERSION:2.0', ...ev('DTSTART:20261120T150000Z', 'DTEND:20261120T160000Z', 'RRULE:FREQ=DAILY;COUNT=3'),
      ...ev('RECURRENCE-ID:20261121T150000Z', 'DTSTART:20261121T170000Z', 'DTEND:20261121T180000Z'), 'END:VCALENDAR'].join('\n');
    assert.equal(parseIcs(text).length, 1, uid); // the exception attaches to the series; it is not shown as a separate "lone" event
    const evs = expand(parseIcs(text), '2026-11-21', '2026-11-21', 'X');
    assert.deepEqual(evs.map((e) => e.start), ['2026-11-21T17:00:00.000Z'], uid); // the moved instance shows; the original 15:00 slot is suppressed
  }
});

test('a TZID that names an inherited object key is an unknown zone, not a crash', () => {
  for (const k of ['constructor', '__proto__', 'toString']) {
    assert.equal(knownZone(k), false, k);
    assert.equal(zoneFor(k), 'America/Chicago', k);
  }
});

test('a TZID that names an inherited key reads as Chicago time in a whole feed, and a Windows zone name still resolves', () => {
  const cal = (tz) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:z', 'DTSTAMP:20260801T000000Z', `DTSTART;TZID=${tz}:20261120T090000`, `DTEND;TZID=${tz}:20261120T100000`, 'SUMMARY:Z', 'END:VEVENT', 'END:VCALENDAR'].join('\n');
  const start = (tz) => expand(parseIcs(cal(tz)), '2026-11-20', '2026-11-20', 'X').map((e) => e.start);
  assert.deepEqual(start('constructor'), ['2026-11-20T15:00:00.000Z']); // 09:00 CST
  assert.deepEqual(start('Pacific Standard Time'), ['2026-11-20T17:00:00.000Z']); // 09:00 PST: not the Chicago fallback
  assert.equal(zoneFor('Pacific Standard Time'), 'America/Los_Angeles');
});

test('ics: a feed with two VCALENDAR blocks keeps the events of both', () => {
  const ev = (u) => `BEGIN:VEVENT\r\nUID:${u}\r\nDTSTAMP:20260101T000000Z\r\nDTSTART:20261120T100000Z\r\nSUMMARY:${u}\r\nEND:VEVENT`;
  const cal = (e) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${e}\r\nEND:VCALENDAR\r\n`;
  const evs = expand(parseIcs(cal(ev('a')) + cal(ev('b'))), '2026-11-20', '2026-11-20', 'X');
  assert.deepEqual(evs.map((e) => e.title).sort(), ['a', 'b']);
});

test('config: an empty or blank numeric env var uses the default, not 0', () => {
  for (const v of ['', '  ']) {
    process.env.TEST_NUM = v;
    assert.equal(num('TEST_NUM', 40.71, -90, 90), 40.71);
  }
  process.env.TEST_NUM = '12';
  assert.equal(num('TEST_NUM', 40.71, -90, 90), 12);
  delete process.env.TEST_NUM;
});

test('nws: phrases become icons, rain only at 20% or more, night swaps the sun', async () => {
  const { nwsIcon } = await import('../src/adapters/nws.js');
  const day = (t, p) => nwsIcon(t, p, true), night = (t, p) => nwsIcon(t, p, false);
  assert.deepEqual(['Sunny', 'Mostly Sunny', 'Partly Cloudy', 'Mostly Cloudy', 'Cloudy', 'Patchy Fog', 'Haze', 'Increasing Clouds'].map((t) => day(t, 0)),
    ['sun', 'mostlysunny', 'part', 'mostlycloudy', 'cloud', 'fog', 'fog', 'part']);
  assert.deepEqual(['Clear', 'Mostly Clear', 'Partly Cloudy', 'Mostly Cloudy', 'Cloudy'].map((t) => night(t, 0)), ['moon', 'mostlyclear', 'nightpart', 'nightmostlycloudy', 'cloud']);
  assert.equal(day('Slight Chance Rain Showers then Partly Cloudy', 21), 'shower');
  assert.equal(night('Slight Chance Rain Showers then Partly Cloudy', 21), 'nightshower');
  assert.equal(day('Mostly Sunny then Slight Chance Rain Showers', 18), 'mostlysunny'); // under 20%: the sky
  assert.equal(day('Chance Snow Showers then Mostly Cloudy', 13), 'mostlycloudy');
  assert.equal(day('Chance Rain And Snow Showers', 12), 'cloud'); // no sky word at all
  assert.deepEqual([['Rain', 80], ['Heavy Rain', 80], ['Light Rain', 40], ['Showers And Thunderstorms', 60], ['Snow', 70], ['Heavy Snow', 90], ['Snow Showers', 50], ['Freezing Rain', 50], ['Rain And Snow', 50], ['Sleet', 50]].map(([t, p]) => day(t, p)),
    ['rain', 'heavyrain', 'rain', 'storm', 'snow', 'heavysnow', 'snowshower', 'freezing', 'freezing', 'freezing']);
  assert.equal(day(undefined, 0), 'cloud'); // never throws on a missing phrase
  // every icon name it can return exists in the page's icon table (ic throws on an unknown name)
  const { wxic } = await import('../../web/src/icons.js');
  ['sun', 'mostlysunny', 'part', 'mostlycloudy', 'cloud', 'fog', 'shower', 'snowshower', 'storm', 'freezing', 'snow', 'heavysnow', 'heavyrain', 'rain', 'lightrain']
    .forEach((n) => { wxic(n); wxic(nwsIcon(n === 'sun' ? 'Sunny' : 'Cloudy', 0, false)); });
  ['moon', 'mostlyclear', 'nightpart', 'nightmostlycloudy', 'nightshower', 'nightsnowshower'].forEach((n) => wxic(n));
  // the page and the server keep one night table each; they must not drift apart
  assert.deepEqual((await import('../src/adapters/nws.js')).NIGHT, (await import('../../web/src/icons.js')).NIGHT);
  // the night twin of every name the day side can return is a known icon too
  ['Rain', 'Heavy Rain', 'Light Rain', 'Showers And Thunderstorms', 'Snow', 'Heavy Snow', 'Snow Showers', 'Freezing Rain', 'Sleet', 'Fog'].forEach((t) => wxic(nwsIcon(t, 80, false)));
});

test('nws: a null or missing hourly temp keeps Open-Meteo\'s temp, but the NWS icon still applies', async () => {
  const { overlay } = await import('../src/adapters/nws.js');
  const om = { current: { temp: 22, code: 3 }, daily: [],
    hourly: [{ time: '2026-11-24T23:00', temp: 21, code: 3 }, { time: '2026-11-25T00:00', temp: 20, code: 3 }, { time: '2026-11-25T01:00', temp: 19, code: 3 }] };
  const nws = { daily: {}, hourly: {
    '2026-11-24T23:00': { temp: null, icon: 'mostlysunny' },
    '2026-11-25T00:00': { icon: 'rain' },
    '2026-11-25T01:00': { temp: 18, icon: 'cloud' } } };
  const w = overlay(om, nws);
  assert.deepEqual(w.hourly.map((x) => [x.temp, x.icon]), [[21, 'mostlysunny'], [20, 'rain'], [18, 'cloud']]);
});

test('nws: periods become dates, the overlay replaces only what NWS has, a failure leaves Open-Meteo alone', async () => {
  const { parseNws, overlay, resetNws } = await import('../src/adapters/nws.js');
  const per = (start, isDaytime, temperature, shortForecast, pop) => ({ startTime: start, isDaytime, temperature, shortForecast, probabilityOfPrecipitation: { value: pop } });
  const nws = parseNws({ properties: { periods: [
    per('2026-11-24T02:00:00-06:00', false, 23, 'Mostly Cloudy', 1), // early morning of the 24th: the evening's night period replaces it
    per('2026-11-24T06:00:00-06:00', true, 39, 'Mostly Cloudy', 5),
    per('2026-11-24T18:00:00-06:00', false, 26, 'Chance Rain And Snow Showers', 12),
    per('2026-11-25T06:00:00-06:00', true, 40, 'Sunny', 0),
  ] } }, { properties: { periods: [per('2026-11-24T23:00:00-06:00', false, 22, 'Mostly Clear', 0)] } });
  assert.deepEqual(nws.daily['2026-11-24'], { hi: 39, icon: 'mostlycloudy', lo: 26, nIcon: 'cloud', pop: 12 });
  const om = { current: { temp: 22, code: 3 },
    daily: [{ date: '2026-11-24', code: 3, hi: 37, lo: 22, precipChance: 12 }, { date: '2026-11-25', code: 3, hi: 38, lo: 28, precipChance: 8 }, { date: '2026-12-02', code: 3, hi: 44, lo: 31, precipChance: 13 }],
    hourly: [{ time: '2026-11-24T23:00', temp: 21, code: 3 }, { time: '2026-11-25T01:00', temp: 20, code: 3 }] };
  const w = overlay(om, nws);
  assert.deepEqual([w.daily[0].hi, w.daily[0].lo, w.daily[0].icon, w.daily[0].nIcon], [39, 26, 'mostlycloudy', 'cloud']);
  assert.deepEqual([w.daily[1].hi, w.daily[1].lo, w.daily[1].icon, w.daily[1].nIcon, w.daily[1].precipChance], [40, 28, 'sun', undefined, 0]); // no night period yet: low and night icon stay Open-Meteo's
  assert.deepEqual(w.daily[2], om.daily[2]); // beyond NWS's 7 days: untouched, still just a code
  assert.deepEqual([w.hourly[0].icon, w.hourly[0].temp, w.hourly[1].icon], ['mostlyclear', 22, undefined]);
  assert.deepEqual([w.current.icon, w.current.temp], ['mostlyclear', 22]); // the page words the icon itself
  assert.equal(om.daily[0].hi, 37); // the input is not changed
  assert.throws(() => parseNws({}, {}), /unexpected NWS/);

  // NWS down: fetchWeather still returns Open-Meteo's weather
  const { fetchWeather } = await import('../src/adapters/weather.js');
  const real = globalThis.fetch, quiet = console.error; console.error = () => {};
  globalThis.fetch = async (url) => String(url).includes('weather.gov') ? new Response('nope', { status: 503 })
    : new Response(JSON.stringify({ current: { time: '2026-11-24T07:15', temperature_2m: 50, weather_code: 3 }, hourly: { time: ['2026-11-24T07:00'], temperature_2m: [50], weather_code: [3] },
      daily: { time: ['2026-11-24'], weather_code: [3], temperature_2m_max: [60], temperature_2m_min: [40], precipitation_probability_max: [5], sunrise: ['2026-11-24T07:30'], sunset: ['2026-11-24T16:55'] } }));
  try {
    resetNws();
    const r = await fetchWeather({ lat: 40.71, lon: -74.01 });
    assert.deepEqual([r.daily[0].hi, r.daily[0].icon, r.current.code], [60, undefined, 3]);
  } finally { globalThis.fetch = real; console.error = quiet; resetNws(); }
});

test('nws: the fetch path looks the grid up once, only follows NWS URLs, and looks again after a failure', async () => {
  const { fetchNws, resetNws, nwsIcon } = await import('../src/adapters/nws.js');
  const per = (start, isDaytime, temperature, shortForecast) => ({ startTime: start, isDaytime, temperature, shortForecast, probabilityOfPrecipitation: { value: 0 } });
  const real = globalThis.fetch, calls = [];
  let mode = 'ok', ua = 'fridge-dashboard';
  globalThis.fetch = async (url, opts) => {
    url = String(url); calls.push(url);
    assert.equal(opts.headers['User-Agent'], ua); // nothing identifying is sent unless NWS_CONTACT is set
    if (url.includes('/points/')) return new Response(JSON.stringify({ properties: { forecast: mode === 'evil' ? 'http://evil.example/f' : 'https://api.weather.gov/gridpoints/OAX/1,2/forecast', forecastHourly: 'https://api.weather.gov/gridpoints/OAX/1,2/forecast/hourly' } }));
    if (mode === 'fail' && url.endsWith('/forecast')) return new Response('x', { status: 500 });
    // evening: the first period is Tonight, with no day period for that date
    return new Response(JSON.stringify({ properties: { periods: [per('2026-11-24T18:00:00-06:00', false, 26, 'Patchy Frost'), per('2026-11-25T06:00:00-06:00', true, 40, 'Sunny')] } }));
  };
  try {
    resetNws();
    const a = await fetchNws({ lat: 40.7128, lon: -74.0060 });
    await fetchNws({ lat: 40.7128, lon: -74.0060 });
    assert.equal(calls.filter((u) => u.includes('/points/40.71,-74.01')).length, 1); // 2 decimals (about 1 km), looked up once
    assert.deepEqual(a.daily['2026-11-24'], { lo: 26, nIcon: 'moon', pop: 0 }); // night only: no hi, no day icon; frost reads as a clear night
    assert.equal(a.daily['2026-11-25'].icon, 'sun');
    mode = 'fail';
    await assert.rejects(fetchNws({ lat: 40.7128, lon: -74.0060 }), /HTTP 500/);
    mode = 'ok'; calls.length = 0;
    await fetchNws({ lat: 40.7128, lon: -74.0060 });
    assert.equal(calls.filter((u) => u.includes('/points/')).length, 1); // the failure cleared the cached grid
    ua = 'fridge-dashboard (me@example.com)';
    await fetchNws({ lat: 40.7128, lon: -74.0060, nwsContact: 'me@example.com' });
    ua = 'fridge-dashboard';
    resetNws(); mode = 'evil';
    await assert.rejects(fetchNws({ lat: 1, lon: 2 }), /unexpected NWS points/);
  } finally { globalThis.fetch = real; resetNws(); }
  assert.equal(nwsIcon('Patchy Frost', 0, true), 'sun');
  assert.equal(nwsIcon('Ice Pellets', 50, true), 'freezing');
  assert.equal(nwsIcon('Nice and Sunny', 30, true), 'sun'); // "ice" only counts as a word (a precipitation chance, or the rule is skipped)
});

test('foldShared: one event on two or three people\'s calendars shows once and lists them all; games and same-calendar copies stay', () => {
  const ev = (id, cal, o = {}) => ({ id, title: 'Dentist', start: '2026-12-10T18:00:00.000Z', end: '2026-12-10T19:00:00.000Z', allDay: false, calendarName: cal, ...o });
  const out = foldShared([ev('a', 'Family'), ev('b', 'John', { title: ' dentist ', start: '2026-12-10T12:00:00-06:00', location: 'Other' }), ev('c', 'Mary'),
    ev('d', 'Family', { end: '2026-12-10T19:30:00.000Z' }), ev('e', 'Family'), ev('g1', 'Huskers', { team: 'husker' }), ev('g2', 'Packers', { team: 'husker' })]);
  assert.deepEqual(out.map((e) => [e.id, e.calendars]), [['a', ['Family', 'John', 'Mary']], ['d', undefined], ['e', undefined], ['g1', undefined], ['g2', undefined]]);
  assert.equal(out[0].calendarName, 'Family');
  assert.deepEqual(out[0].also, [{ calendar: 'John', uid: undefined, rid: null }, { calendar: 'Mary', uid: undefined, rid: null }]); // the other copies, for edits
  const [m] = foldShared([ev('a', 'Family', { notes: 'Bring forms' }), ev('b', 'John', { location: 'Example Dental', notes: '#countdown' })]);
  assert.deepEqual([m.location, m.notes], ['Example Dental', 'Bring forms\n\n#countdown']); // nothing from the second copy is lost
  // a view-only feed listed first: the person's copy is the one an edit names, and the other stays listed
  const copies = [ev('s', 'School', { uid: 'u1', rid: 'r1' }), ev('j', 'John', { uid: 'u2', rid: 'r2' })];
  const [p] = foldShared(copies, new Set(['john']));
  assert.deepEqual([p.calendarName, p.uid, p.id, p.calendars, p.also], ['John', 'u2', 'j', ['School', 'John'], [{ calendar: 'School', uid: 'u1', rid: 'r1' }]]);
  assert.equal(p.rid, 'r2');
});

test('weather: Open-Meteo gets the coordinates to 2 decimals (about 1 km), not the house\'s exact spot', async () => {
  const { weatherUrl } = await import('../src/adapters/weather.js');
  assert.match(weatherUrl({ lat: 40.712784, lon: -74.005941 }), /latitude=40\.71&longitude=-74\.01&/);
});

test('expansion stops a day past the window: an hourly series in a 39-day window is not reported as over the cap', () => {
  const quiet = console.warn; const seen = [];
  console.warn = (m) => seen.push(m);
  resetLogOnce();
  try {
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:hourly@t', 'DTSTAMP:20260101T000000Z', 'DTSTART:20261101T000000Z', 'DTEND:20261101T003000Z', 'RRULE:FREQ=HOURLY', 'SUMMARY:Hourly', 'END:VEVENT', 'END:VCALENDAR'].join('\n');
    const evs = expand(parseIcs(ics), '2026-11-02', '2026-12-10', 'X'); // 39 x 24 = 936, + a day of slack each side < 1000; the old 30-day overshoot built 720 more
    assert.ok(evs.length >= 900 && evs.length < 1000, String(evs.length));
    assert.deepEqual(seen.filter((m) => /more than 1000/.test(m)), []);
  } finally { console.warn = quiet; }
});

test('data: the sample path hands the editable names to the fold', async () => {
  const at = { start: '2026-10-22T18:00:00.000Z', end: '2026-10-22T19:00:00.000Z', allDay: false, title: 'Dentist' };
  const data = createData({ weatherLive: false, ical: [], people: new Set(['john']) }, { weather: {}, calendar: { events: [{ ...at, id: 's', calendarName: 'School' }, { ...at, id: 'j', calendarName: 'John' }] } });
  assert.equal((await data.events('2026-10-22', '2026-10-22')).value[0].calendarName, 'John');
});

test('calendarSource: a feed that turns unreadable keeps serving the last good copy', async () => {
  const real = globalThis.fetch;
  let body = fixture('allday');
  globalThis.fetch = async () => new Response(body);
  try {
    const src = calendarSource({ name: 'Family', url: 'https://x.test/a' });
    await src('2026-10-01', '2026-10-31');
    body = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nNO COLON HERE\r\nEND:VEVENT\r\nEND:VCALENDAR';
    src.refresh();
    const r = await src('2026-10-01', '2026-10-30'); // a range not read before, so only the kept feed can answer it
    assert.deepEqual([r.events.length, r.stale], [2, true]);
  } finally { globalThis.fetch = real; }
});

test('.env: a quoted ICAL_URLS may put one calendar on each line', () => {
  const env = Object.fromEntries(parseEnv('PORT=8080\r\nICAL_URLS="\r\nFamily=https://x.test/a.ics?k=1\r\n# Off=https://x.test/off.ics\r\nPartner=webcal://y.test/b.ics\r\n"\r\nPLACE=\'Omaha\'\r\nEMPTY=\nHOST=h\n'));
  assert.deepEqual([env.PORT, env.PLACE, env.EMPTY, env.HOST], ['8080', 'Omaha', '', 'h']);
  assert.deepEqual(parseIcalUrls(env.ICAL_URLS).map((c) => c.name), ['Family', 'Partner']);
});

test('NWS alerts: only live warnings, watches and advisories, a tornado warning first, ends over expires', async () => {
  const { parseAlerts } = await import('../src/adapters/nws.js');
  const f = (event, extra) => ({ properties: { event, status: 'Actual', messageType: 'Alert', severity: 'Severe', onset: '2026-10-21T19:00:00-05:00', ends: null, expires: '2026-10-21T21:00:00-05:00', ...extra } });
  const out = parseAlerts({ features: [f('Flood Watch', { ends: '2026-10-22T00:00:00-05:00' }), f('Special Weather Statement'), f('Blizzard Warning', { severity: 'Extreme', onset: '2026-10-21T18:00:00-05:00' }),
    f('Wind Advisory', { status: 'Test' }), f('Frost Advisory', { messageType: 'Cancel' }), f('Tornado Warning', { severity: 'Extreme' })] });
  assert.deepEqual(out.map((a) => a.event), ['Tornado Warning', 'Blizzard Warning', 'Flood Watch']);
  assert.equal(out[0].ends, '2026-10-21T21:00:00-05:00');
  assert.equal(out[2].ends, '2026-10-22T00:00:00-05:00');
  assert.throws(() => parseAlerts({}), /alerts/);
});

test('NWS alerts through data.js: the answer is passed on, and a failure after a good read is still logged', async (t) => {
  const { createData } = await import('../src/data.js');
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1_000_000 });
  const real = globalThis.fetch, quiet = console.error, seen = [];
  let fail = false, calls = 0;
  globalThis.fetch = async () => { calls++; if (fail) throw new Error('down'); return new Response(JSON.stringify({ features: [{ properties: { event: 'Tornado Warning', status: 'Actual' } }] })); };
  console.error = (...a) => seen.push(a.join(' '));
  try {
    const data = createData({ weatherLive: true, lat: 41, lon: -96, ical: [] });
    assert.equal((await data.alerts()).value[0].event, 'Tornado Warning');
    fail = true;
    t.mock.timers.tick(31_000);
    assert.equal((await data.alerts()).value[0].event, 'Tornado Warning'); // the last answer is kept
    await new Promise((r) => setImmediate(r));
    assert.match(seen.join('\n'), /weather alerts/);
    const before = calls;
    t.mock.timers.tick(60_000); // the timer reads with no page asking
    assert.ok(calls > before);
  } finally { globalThis.fetch = real; console.error = quiet; }
});

test('alerts are late 15 minutes after the last good read, or after a start with none; sample data never is', async (t) => {
  const { createData } = await import('../src/data.js');
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const real = globalThis.fetch, quiet = console.error;
  let fail = true;
  globalThis.fetch = async () => { if (fail) throw new Error('down'); return new Response(JSON.stringify({ features: [] })); };
  console.error = () => {};
  const live = () => createData({ weatherLive: true, lat: 41, lon: -96, ical: [] });
  try {
    const data = live();
    await data.alerts();
    assert.deepEqual([data.status.alerts, data.alertsLate()], ['down', false]);
    t.mock.timers.tick(15 * 60_000);
    assert.equal(data.alertsLate(), false);
    t.mock.timers.tick(1);
    assert.equal(data.alertsLate(), true);
    fail = false;
    await data.alerts();
    assert.deepEqual([data.status.alerts, data.alertsLate()], ['ok', false]);
    fail = true;
    t.mock.timers.tick(31_000);
    await data.alerts(); // starts the refresh that fails
    await new Promise((r) => setImmediate(r));
    assert.equal(data.status.alerts, 'stale');
    t.mock.timers.tick(15 * 60_000);
    assert.equal(data.alertsLate(), true);
    const sample = createData({ weatherLive: false, ical: [] });
    t.mock.timers.tick(60 * 60_000);
    assert.deepEqual([sample.status.alerts, sample.alertsLate()], ['mock', false]);
  } finally { globalThis.fetch = real; console.error = quiet; }
});
