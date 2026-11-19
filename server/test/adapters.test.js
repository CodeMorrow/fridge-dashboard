import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseIcs, expand, calendarSource } from '../src/adapters/calendar-ics.js';
import { normalize, wmoText } from '../src/adapters/weather.js';
import { cached } from '../src/cache.js';
import { parseIcalUrls } from '../src/config.js';
import { dayStart, keyOf, addKey } from '../src/tz.js';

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

test('cached: serves stale on upstream failure and does not retry right away', async () => {
  let n = 0, fail = false;
  const get = cached(1, async () => { n++; if (fail) throw new Error('down'); return 'good'; });
  assert.deepEqual(await get(), { value: 'good', stale: false });
  await new Promise((r) => setTimeout(r, 5));
  fail = true;
  assert.deepEqual(await get(), { value: 'good', stale: true });
  await get();
  assert.equal(n, 2); // second stale read did not call upstream again
  const never = cached(1, async () => { throw new Error('down'); });
  await assert.rejects(never(), /down/);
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
  assert.deepEqual(w.current, { temp: 52, code: 0, text: 'Sunny', hi: 68, lo: 47 });
  assert.deepEqual(w.daily[1], { date: '2026-10-22', code: 61, hi: 59, lo: 44, precipChance: 0, sunrise: '2026-10-22T07:31', sunset: '2026-10-22T18:14' });
  assert.equal(w.hourly[0].time, '2026-10-21T07:00');
  assert.equal(w.hourly[1].time, '2026-10-21T09:00'); // every second hour
  assert.equal(w.hourly.length, 9); // 07:00..23:00 is all that's left of this one-day fixture; real data has days of hours, capped at 12
  assert.throws(() => normalize({ current: {}, daily: {} }), /unexpected/);
  assert.equal(wmoText(80), 'Showers');
});

test('config: a URL\'s own "=" is not taken for the name separator, and errors never echo the value (it is a credential)', () => {
  const secret = 'https://calendar.google.com/calendar/ical/x%40y.com/private-FAKETOKEN123/basic.ics?cid=1';
  assert.deepEqual(parseIcalUrls(secret), [{ name: 'Calendar', url: secret }]);
  assert.deepEqual(parseIcalUrls('Family=' + secret), [{ name: 'Family', url: secret }]);
  assert.deepEqual(parseIcalUrls('"Family=' + secret + '"'), [{ name: 'Family', url: secret }]); // quoted .env value
  for (const bad of [secret.replace('https', 'http'), 'Family=ftp://x/private-FAKETOKEN123', 'private-FAKETOKEN123']) {
    assert.throws(() => parseIcalUrls(bad), (e) => /entry 1 is not a valid https URL/.test(e.message) && !/FAKETOKEN|google|ftp/.test(e.message));
  }
});

test('config: ICAL_URLS parsing', () => {
  assert.deepEqual(parseIcalUrls('Family=https://x.test/a.ics?k=1, Mary=webcal://y.test/b.ics'), [{ name: 'Family', url: 'https://x.test/a.ics?k=1' }, { name: 'Mary', url: 'https://y.test/b.ics' }]);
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
