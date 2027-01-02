import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { parseIcs, expand, expandBounded, calendarSource, resetLogOnce } from '../src/adapters/calendar-ics.js';

const TZ = `BEGIN:VTIMEZONE
TZID:America/Chicago
BEGIN:DAYLIGHT
TZOFFSETFROM:-0600
TZOFFSETTO:-0500
TZNAME:CDT
DTSTART:19700308T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU
END:DAYLIGHT
BEGIN:STANDARD
TZOFFSETFROM:-0500
TZOFFSETTO:-0600
TZNAME:CST
DTSTART:19701101T020000
RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU
END:STANDARD
END:VTIMEZONE`;
const feed = (...events) => ['BEGIN:VCALENDAR', 'VERSION:2.0', TZ, ...events, 'END:VCALENDAR'].join('\n');
const vevent = (uid, start, end, rule, extra = '') => ['BEGIN:VEVENT', `UID:${uid}`, 'DTSTAMP:20260101T000000Z', `DTSTART${start}`, `DTEND${end}`, `RRULE:${rule}`, extra, `SUMMARY:${uid} ${rule}`, 'END:VEVENT'].join('\n');

test('skipping ahead on long daily/weekly series gives exactly the events a full walk from the start gives', () => {
  const rules = ['FREQ=DAILY', 'FREQ=DAILY;INTERVAL=3', 'FREQ=DAILY;INTERVAL=2;BYDAY=MO,TU,TH', 'FREQ=WEEKLY', 'FREQ=WEEKLY;INTERVAL=3;BYDAY=MO,TH',
    'FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO;WKST=SU', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO;WKST=MO', 'FREQ=DAILY;UNTIL=20261125T120000Z', 'FREQ=WEEKLY;BYDAY=TU;UNTIL=20271231T000000Z', 'FREQ=DAILY;BYHOUR=7,19'];
  const starts = [[';TZID=America/Chicago:20120106T233000', ';TZID=America/Chicago:20120107T003000'], [';VALUE=DATE:20250214', ';VALUE=DATE:20250215'], [':20250301T150000Z', ':20250301T160000Z']];
  const extras = ['', 'EXDATE;TZID=America/Chicago:20261120T233000\nEXDATE:20261121T150000Z\nRDATE;TZID=America/Chicago:20261124T100000'];
  const events = [];
  let n = 0;
  for (const r of rules) for (const [s, e] of starts) for (const x of extras) events.push(vevent(`s${n++}@t`, s, e, r, x));
  const parsed = parseIcs(feed(...events));
  // windows include the March and November DST changes, a week and a multi-week range
  for (const [from, to] of [['2026-03-05', '2026-03-12'], ['2026-03-13', '2026-03-17'], ['2026-11-01', '2026-11-03'], ['2026-11-18', '2026-12-12']]) {
    const key = (e) => `${e.title}|${e.start}|${e.end}`;
    const full = expand(parsed, from, to, 'X', { full: true }).map(key).sort();
    const fast = expand(parsed, from, to, 'X').map(key).sort();
    assert.ok(full.length > 100, 'the corpus must produce events in every window');
    assert.deepEqual(fast, full, `window ${from}..${to}`);
  }
});

test('skipping ahead on hourly/minutely series gives exactly the events a full walk from the start gives', () => {
  const cases = [['FREQ=HOURLY;INTERVAL=5', '20260105T0'], ['FREQ=HOURLY;BYDAY=MO,TH', '20260105T0'], ['FREQ=MINUTELY;INTERVAL=97', '20261024T0'], ['FREQ=MINUTELY;INTERVAL=45;UNTIL=20261102T120000Z', '20261024T0']];
  const zones = [';TZID=America/Chicago:', ':', ';TZID=Asia/Tokyo:'];
  const events = [];
  let n = 0;
  for (const [r, d] of cases) for (const z of zones) events.push(vevent(`h${n++}@t`, `${z}${d}93000${z === ':' ? 'Z' : ''}`, `${z}${d}94500${z === ':' ? 'Z' : ''}`, r));
  const parsed = parseIcs(feed(...events));
  for (const [from, to] of [['2026-03-05', '2026-03-09'], ['2026-03-13', '2026-03-16'], ['2026-11-01', '2026-11-02']]) {
    const key = (e) => `${e.title}|${e.start}|${e.end}`;
    const full = expand(parsed, from, to, 'X', { full: true }).map(key).sort();
    const fast = expand(parsed, from, to, 'X').map(key).sort();
    assert.ok(full.length > 20, 'the corpus must produce events in the window');
    assert.deepEqual(fast, full, `window ${from}..${to}`);
  }
});

test('a MINUTELY series that started years ago still yields events in the window (it used to hit the iteration cap and yield none)', () => {
  const parsed = parseIcs(feed(vevent('m@t', ';TZID=America/Chicago:20200101T090000', ';TZID=America/Chicago:20200101T091500', 'FREQ=MINUTELY;INTERVAL=7')));
  assert.ok(expand(parsed, '2026-03-05', '2026-03-12', 'X').length > 0);
});

test('a feed with hundreds of long-running series expands within the time budget', () => {
  const events = [];
  for (let i = 0; i < 150; i++) events.push(vevent(`d${i}@t`, ';TZID=America/Chicago:20100101T070000', ';TZID=America/Chicago:20100101T071500', 'FREQ=DAILY'));
  for (let i = 0; i < 300; i++) events.push(vevent(`w${i}@t`, ';TZID=America/Chicago:20120102T180000', ';TZID=America/Chicago:20120102T190000', 'FREQ=WEEKLY;BYDAY=MO,WE'));
  for (let i = 0; i < 200; i++) events.push(['BEGIN:VEVENT', `UID:o${i}@t`, 'DTSTAMP:20260101T000000Z', 'DTSTART:20261120T150000Z', 'DTEND:20261120T160000Z', `SUMMARY:one-off ${i}`, 'END:VEVENT'].join('\n'));
  const parsed = parseIcs(feed(...events));
  const t0 = Date.now();
  const week = expand(parsed, '2026-11-19', '2026-11-25', 'X');
  const ms = Date.now() - t0;
  assert.equal(week.filter((e) => e.title.startsWith('d')).length, 150 * 7);
  // Measured 2026-11-22: about 0.3 s idle with the skip-ahead, about 9 s walking every series from its start. 5 s tolerates a busy CI
  // runner and still catches the full walk; it does not catch a fast-path slowdown to 1-3 s (the differential test guards correctness).
  assert.ok(ms < 5000, `expanding took ${ms} ms`);
});

test('when a window has too many events, the earliest are kept whatever order the feed lists them in', () => {
  const quiet = console.warn; console.warn = () => {};
  try {
    const busy = Array.from({ length: 6 }, (_, i) => vevent(`h${i}@t`, ':20261101T060000Z', ':20261101T061500Z', 'FREQ=HOURLY')); // ~980 each in the window
    const early = ['BEGIN:VEVENT', 'UID:early@t', 'DTSTAMP:20260101T000000Z', 'DTSTART:20261031T150000Z', 'DTEND:20261031T160000Z', 'SUMMARY:early', 'END:VEVENT'].join('\n');
    const out = expand(parseIcs(feed(...busy, early)), '2026-10-31', '2026-12-11', 'X');
    assert.equal(out.length, 5000);
    assert.equal(out[0].title, 'early');
  } finally { console.warn = quiet; }
});

test('a moved instance is listed once whatever zone its RECURRENCE-ID is written in', () => {
  const ov = (uid, rid) => ['BEGIN:VEVENT', `UID:${uid}`, 'DTSTAMP:20260101T000000Z', `RECURRENCE-ID${rid}`, 'DTSTART;TZID=America/Chicago:20261120T130000', 'DTEND;TZID=America/Chicago:20261120T140000', `SUMMARY:moved ${uid}`, 'END:VEVENT'].join('\n');
  const chi = [';TZID=America/Chicago:20260101T090000', ';TZID=America/Chicago:20260101T100000'];
  const utc = [':20260101T150000Z', ':20260101T160000Z'];
  const parsed = parseIcs(feed(
    vevent('a@t', ...chi, 'FREQ=DAILY'), ov('a@t', ':20261120T150000Z'), // Chicago series, UTC override
    vevent('b@t', ...chi, 'FREQ=DAILY'), ov('b@t', ';TZID=America/Chicago:20261120T090000'),
    vevent('c@t', ...utc, 'FREQ=DAILY'), ov('c@t', ';TZID=America/Chicago:20261120T090000'), // UTC series, Chicago override
    // ical.js also matches an override by wall-clock time alone, so these must be skipped in the series too
    vevent('d@t', ...chi, 'FREQ=DAILY'), ov('d@t', ':20261120T090000'), // floating override, same wall time
    vevent('e@t', ...chi, 'FREQ=DAILY'), ov('e@t', ';TZID=America/New_York:20261120T090000'), // other zone, same wall time
    vevent('f@t', ...utc, 'FREQ=DAILY'), ov('f@t', ':20261120T150000'), // UTC series, floating override: wall time matches only in UTC
  ));
  for (const full of [true, false]) {
    const days = expand(parsed, '2026-11-19', '2026-11-20', 'X', { full }).filter((e) => e.start.startsWith('2026-11-20'));
    assert.deepEqual(days.map((e) => e.title).sort(), ['moved a@t', 'moved b@t', 'moved c@t', 'moved d@t', 'moved e@t', 'moved f@t'], `full=${full}`);
  }
});

// ical.js never returns from next() for these (a child process with a timeout, so a regression fails the test instead of hanging the suite)
test('a MINUTELY/SECONDLY rule whose BYHOUR can never be reached is skipped; reachable ones still expand', () => {
  const script = `
    import { parseIcs, expand } from ${JSON.stringify(new URL('../src/adapters/calendar-ics.js', import.meta.url).href)};
    const rule = process.argv[1];
    const t = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:h', 'DTSTAMP:20260801T000000Z', 'DTSTART:' + (process.argv[2] || '20200101T000000Z'), 'DTEND:20200101T010000Z', 'RRULE:' + rule, 'SUMMARY:h', 'END:VEVENT', 'END:VCALENDAR'].join('\\n');
    console.log(expand(parseIcs(t), '2026-11-19', '2026-11-22', 'X').length);`;
  const count = (rule, start = '20200101T000000Z') => {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script, rule, start], { encoding: 'utf8', timeout: 10000 });
    assert.equal(r.status, 0, rule + ' did not finish: ' + (r.error || r.stderr));
    return Number(r.stdout.trim().split('\n').pop());
  };
  for (const rule of ['FREQ=MINUTELY;INTERVAL=1440;BYHOUR=9,14,22', 'FREQ=MINUTELY;INTERVAL=720;BYHOUR=9', 'FREQ=SECONDLY;INTERVAL=86400;BYHOUR=9']) assert.equal(count(rule), 0, rule);
  for (const rule of ['FREQ=MINUTELY;INTERVAL=720;BYHOUR=0,12', 'FREQ=MINUTELY;INTERVAL=1440;BYHOUR=0,9', 'FREQ=MINUTELY;INTERVAL=7;BYHOUR=9']) assert.ok(count(rule) > 0, rule);
  assert.ok(count('FREQ=MINUTELY;INTERVAL=1440;BYHOUR=9;BYMINUTE=30', '20200101T080000Z') > 0, 'BYMINUTE lets ical.js reach 09:30'); // was wrongly skipped
});

test('a series that makes ical.js loop forever is dropped and logged once; the rest of the window and later windows are unaffected', async () => {
  resetLogOnce();
  const good = vevent('good', ':20260101T100000Z', ':20260101T110000Z', 'FREQ=DAILY');
  const hang = vevent('hang', ':20260101T100000Z', ':20260101T110000Z', 'FREQ=MINUTELY;BYMONTHDAY=31;BYMONTH=2');
  const hang2 = vevent('hang2', ':20260101T100000Z', ':20260101T110000Z', 'FREQ=HOURLY;BYMONTHDAY=31;BYMONTH=2');
  const text = feed(hang, good, hang2);
  const warns = [], warn = console.warn;
  console.warn = (m) => warns.push(m);
  const dropped = new Set();
  try {
    const t0 = Date.now();
    const out = await expandBounded(text, '2026-11-22', '2026-11-24', 'c', { timeoutMs: 400, dropped });
    assert.ok(Date.now() - t0 < 5000);
    assert.equal(out.length, 3); // one 'good' occurrence per day
    assert.deepEqual([...dropped].sort(), ['hang', 'hang2']);
    assert.equal(warns.filter((w) => /dropped series hang\b/.test(w)).length, 1);
    // a series already dropped is skipped: with a 60 s limit this would hang the test if it were walked again
    await expandBounded(text, '2026-12-01', '2026-12-02', 'c', { timeoutMs: 60_000, dropped });
  } finally { console.warn = warn; }
});

test('expandBounded: a feed that cannot be parsed rejects instead of hanging or crashing', async () => {
  const bad = 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:x\nDTSTART:20260101T100000Z\nRRULE:FREQ=MINUTELY;BYMINUTE=61\nEND:VEVENT\nEND:VCALENDAR';
  await assert.rejects(expandBounded(bad, '2026-11-22', '2026-11-24', 'c', { timeoutMs: 2000 }), /could not be read/);
});

test('calendarSource: a hanging series is dropped, the window is shared between concurrent requests, and a refetch of new text starts clean', async () => {
  const good = vevent('good', ':20260101T100000Z', ':20260101T110000Z', 'FREQ=DAILY');
  const hang = vevent('hang', ':20260101T100000Z', ':20260101T110000Z', 'FREQ=MINUTELY;BYMONTHDAY=31;BYMONTH=2');
  const realFetch = globalThis.fetch, warn = console.warn;
  let hits = 0;
  globalThis.fetch = async () => { hits++; return new Response(feed(hang, good)); };
  console.warn = () => {};
  try {
    const src = calendarSource({ name: 'F', url: 'https://x.test/a.ics', timeoutMs: 400 });
    const [a, b] = await Promise.all([src('2026-11-22', '2026-11-23'), src('2026-11-22', '2026-11-23')]);
    assert.equal(a.events.length, 2);
    assert.equal(a.events, b.events, 'one expansion shared by both requests');
    assert.equal(hits, 1);
  } finally { globalThis.fetch = realFetch; console.warn = warn; }
});

test('calendarSource: a window that fails is not retried straight away', async () => {
  const hangs = Array.from({ length: 6 }, (_, i) => vevent('h' + i, ':20260101T100000Z', ':20260101T110000Z', 'FREQ=MINUTELY;BYMONTHDAY=31;BYMONTH=2'));
  const realFetch = globalThis.fetch, warn = console.warn;
  globalThis.fetch = async () => new Response(feed(...hangs));
  console.warn = () => {};
  try {
    const src = calendarSource({ name: 'F', url: 'https://x.test/b.ics', timeoutMs: 200 });
    await assert.rejects(src('2026-11-22', '2026-11-23'), /kept timing out/); // 5 attempts of at least 200 ms each
    const t = Date.now();
    await assert.rejects(src('2026-11-22', '2026-11-23'), /kept timing out/);
    assert.ok(Date.now() - t < 900, 'the second request gets the remembered failure');
  } finally { globalThis.fetch = realFetch; console.warn = warn; }
});

test('a problem in the feed is logged once, not again by every worker', async () => {
  resetLogOnce();
  const text = feed(vevent('good', ':20260101T100000Z', ':20260101T110000Z', 'FREQ=DAILY'), vevent('bad', ':20260101T100000Z', ':20260101T110000Z', 'FREQ=MINUTELY;BYMINUTE=61'));
  // a worker's own console.warn goes straight to stderr, so watch stderr (the main thread's console.warn ends up there too)
  const seen = [], write = process.stderr.write;
  process.stderr.write = (c, ...r) => { seen.push(String(c)); return write.call(process.stderr, c, ...r); };
  try {
    parseIcs(text); // what the fetch does
    await expandBounded(text, '2026-11-22', '2026-11-23', 'c');
    await expandBounded(text, '2026-12-01', '2026-12-02', 'c');
    await new Promise((r) => setTimeout(r, 200)); // a worker's stderr reaches the main thread a moment later
  } finally { process.stderr.write = write; }
  assert.equal(seen.join('').split('unreadable').length - 1, 1, seen.join(''));
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(cond, ms = 10_000) { const end = Date.now() + ms; while (!cond()) { if (Date.now() > end) throw new Error('timed out waiting'); await sleep(10); } }

test('calendarSource: an identical refetch keeps the dropped series, a refetch of changed text starts clean', async () => {
  const good = vevent('good', ':20260101T100000Z', ':20260101T110000Z', 'FREQ=DAILY');
  const hang = vevent('hang', ':20260101T100000Z', ':20260101T110000Z', 'FREQ=MINUTELY;BYMONTHDAY=31;BYMONTH=2');
  const other = vevent('other', ':20260101T120000Z', ':20260101T130000Z', 'FREQ=DAILY');
  let body = feed(hang, good), hits = 0, closed = 0;
  const realFetch = globalThis.fetch, realNow = Date.now, warn = console.warn;
  let skew = 0;
  Date.now = () => realNow.call(Date) + skew; // jump past the 5 minute feed cache; real time still passes, the worker limit needs it
  // the body reports when it has been read to the end, so the test knows the refetch is done (parse and cache write follow at once)
  globalThis.fetch = async () => { hits++; const bytes = new TextEncoder().encode(body); let sent = false; return new Response(new ReadableStream({ pull(c) { if (sent) { c.close(); closed++; } else { c.enqueue(bytes); sent = true; } } })); };
  console.warn = () => {};
  const src = calendarSource({ name: 'F', url: 'https://x.test/c.ics', timeoutMs: 3000 }); // long, so a slow machine's quick answer stays well under it
  const refetch = async () => { const n = closed; skew += 6 * 60_000; await src('2026-11-22', '2026-11-23'); await until(() => closed > n); await sleep(50); };
  const timed = async (a, b) => { const t = Date.now(); await src(a, b); return Date.now() - t; };
  try {
    assert.ok(await timed('2026-11-22', '2026-11-23') >= 2900, 'first window waits out the hang');
    await refetch(); // same text again
    assert.ok(await timed('2026-11-24', '2026-11-25') < 2700, 'the dropped series is still skipped'); // a skip is quick; trying it again waits >= 2900
    body = feed(hang, good, other);
    await refetch();
    assert.ok(await timed('2026-11-26', '2026-11-27') >= 2900, 'new text: the series is tried (and dropped) again');
    assert.equal(hits, 3);
  } finally { globalThis.fetch = realFetch; Date.now = realNow; console.warn = warn; }
});

test('calendarSource: a remembered failure is retried once failMs has passed', async () => {
  const hangs = Array.from({ length: 6 }, (_, i) => vevent('h' + i, ':20260101T100000Z', ':20260101T110000Z', 'FREQ=MINUTELY;BYMONTHDAY=31;BYMONTH=2'));
  const realFetch = globalThis.fetch, warn = console.warn;
  globalThis.fetch = async () => new Response(feed(...hangs));
  console.warn = () => {};
  try {
    const src = calendarSource({ name: 'F', url: 'https://x.test/d.ics', timeoutMs: 200, failMs: 300 });
    await assert.rejects(src('2026-11-22', '2026-11-23'), /kept timing out/);
    await assert.rejects(src('2026-11-22', '2026-11-23'), /kept timing out/); // still remembered
    await sleep(500);
    const r = await src('2026-11-22', '2026-11-23'); // five of the six are already dropped; the retry drops the last and succeeds
    assert.deepEqual(r.events, []);
  } finally { globalThis.fetch = realFetch; console.warn = warn; }
});

test('calendarSource: a dropped series makes the window partial; a window that fails later serves its last good events, unless they are a day old', async () => {
  const good = vevent('good', ':20260101T100000Z', ':20260101T110000Z', 'FREQ=DAILY');
  const hang = vevent('hang', ':20260101T100000Z', ':20260101T110000Z', 'FREQ=MINUTELY;BYMONTHDAY=31;BYMONTH=2');
  const hangs = Array.from({ length: 12 }, (_, i) => vevent('h' + i, ':20260101T100000Z', ':20260101T110000Z', 'FREQ=MINUTELY;BYMONTHDAY=31;BYMONTH=2'));
  const realFetch = globalThis.fetch, realNow = Date.now, warn = console.warn;
  let body = feed(good), skew = 0, hits = 0;
  Date.now = () => realNow.call(Date) + skew;
  globalThis.fetch = async () => { hits++; return new Response(body); };
  console.warn = () => {};
  try {
    const src = calendarSource({ name: 'F', url: 'https://x.test/e.ics', timeoutMs: 200 });
    // the feed refreshes in the background after 5 minutes: ask once, wait for the fetch to land
    const refetch = async () => { const n = hits; skew += 6 * 60_000; await src('2026-11-30', '2026-11-30').catch(() => {}); await until(() => hits > n); await sleep(100); };
    const a = await src('2026-11-22', '2026-11-23');
    assert.equal(a.partial, false);
    body = feed(hang, good); await refetch();
    const b = await src('2026-11-22', '2026-11-23');
    assert.equal(b.events.length, 2);
    assert.equal(b.partial, true, 'a series was dropped: the events may be missing some');
    assert.equal(b.stale, false, 'the data itself is fresh');
    body = feed(...hangs); await refetch();
    const c = await src('2026-11-22', '2026-11-23'); // expansion rejects now; the earlier events are served instead
    assert.deepEqual(c.events, b.events);
    assert.equal(c.stale, true);
    assert.equal(c.at, b.at, 'the age is that of the events shown');
    await assert.rejects(src('2026-12-01', '2026-12-02'), /kept timing out/); // a window never expanded has nothing to fall back on
    skew += 25 * 3600e3;
    await assert.rejects(src('2026-11-22', '2026-11-23'), /kept timing out/); // the last good events are too old now
    assert.equal(src.lastAt(), b.at, 'it still knows when it last had events, for "not loading since"');
  } finally { globalThis.fetch = realFetch; Date.now = realNow; console.warn = warn; }
});

test('events carry their UID, and one of a repeating series the start it was first given (a moved one too)', async () => {
  const { readFileSync } = await import('node:fs');
  const evs = expand(parseIcs(readFileSync(new URL('./fixtures/recurring.ics', import.meta.url), 'utf8')), '2026-09-08', '2026-09-22', 'Family');
  assert.deepEqual(evs.map((e) => [e.uid, e.start, e.rid]), [
    ['weekly-soccer@test', '2026-09-08T22:30:00.000Z', '2026-09-08T22:30:00.000Z'],
    ['weekly-soccer@test', '2026-09-22T23:30:00.000Z', '2026-09-22T22:30:00.000Z'], // moved an hour later; Sep 15 is excluded
  ]);
  const one = expand(parseIcs(feed(['BEGIN:VEVENT', 'UID:lone@test', 'DTSTAMP:20260101T000000Z', 'DTSTART;VALUE=DATE:20260910', 'SUMMARY:x', 'END:VEVENT'].join('\n'))), '2026-09-10', '2026-09-10', 'Family');
  assert.deepEqual([one[0].uid, 'rid' in one[0]], ['lone@test', false]);
});
