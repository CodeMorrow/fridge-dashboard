// Google Calendar "secret address in iCal format" (read only). The URL is a credential: never log it or put it in an error message.
import ICAL from 'ical.js';
import { Worker } from 'node:worker_threads';
import { addKey, dayStart, wallToUtc, zoneFor, knownZone, pad } from '../tz.js';
import { cached } from '../cache.js';
import { getText } from '../http-util.js';

const dateStr = (t) => `${t.year}-${pad(t.month)}-${pad(t.day)}`;
const MAX_HITS = 1000; // events one series may add to one window (a FREQ=SECONDLY rule would otherwise emit hundreds of thousands)
const MAX_OUT = 5000; // and events returned for one window in total
const MAX_ITER = 200_000; // a daily series for 500 years; far beyond real data, only stops a runaway rule
// Problems in a feed repeat on every refresh; say each one once. Messages are cut short (parser errors can echo a whole bad line).
const logged = new Set();
const short = (s, n = 120) => String(s).replace(/\s+/g, ' ').slice(0, n);
function logOnce(key, msg) {
  if (logged.size > 500) logged.clear();
  const text = short(msg, 200);
  if (!logged.has(key) && !logged.has(text)) { logged.add(key); logged.add(text); console.warn(text); } // by text too: a worker forwards its warnings
}
export const resetLogOnce = () => logged.clear(); // tests only
export const uidOf = (comp) => short(comp.getFirstPropertyValue('uid') || '?', 60);

// One unreadable event (bad date, bad rule, no start) must never take the rest of the calendar with it.
export function parseIcs(text) {
  text = text.replace(/^\uFEFF/, ''); // a UTF-8 byte-order mark would make the parser fail on the first line
  let root;
  try { const j = ICAL.parse(text); if (Array.isArray(j[0])) throw new Error('several calendars'); root = new ICAL.Component(j); } catch (e) { root = new ICAL.Component(ICAL.parse(dropUnreadable(text))); } // some block has text the parser rejects; retried once, never recursively
  root.getAllSubcomponents('vtimezone').forEach((z) => { try { ICAL.TimezoneService.register(z); } catch (e) { logOnce('vtz', `calendar: a time zone definition was ignored: ${short(e.message)}`); } });
  const masters = [], byUid = Object.create(null), lone = [], exceptions = [];
  root.getAllSubcomponents('vevent').forEach((c) => {
    try {
      // ical.js would otherwise attach EVERY moved/edited instance in the file to EVERY series (ignoring UID); an empty list switches that off
      const ev = new ICAL.Event(c, { exceptions: [] });
      if (!ev.startDate) throw new Error('no start time');
      if (ev.isRecurrenceException()) exceptions.push(ev);
      else { masters.push(ev); if (!byUid[ev.uid]) byUid[ev.uid] = ev; } // two events sharing a UID are both kept
    } catch (e) { logOnce('ev:' + uidOf(c) + e.message, `calendar: skipped event ${uidOf(c)}: ${short(e.message)}`); }
  });
  // moved / edited single instances attach to their own series (same UID); an orphan exception is shown on its own
  exceptions.forEach((ex) => { if (byUid[ex.uid]) byUid[ex.uid].relateException(ex); else lone.push(ex); });
  return masters.concat(lone);
}

// The parser rejected the file as a whole. Parse each VTIMEZONE block, then each VEVENT block (with the good time zones), on its own
// and keep the ones that read.
function dropUnreadable(text) {
  const reads = (body, what) => {
    try { ICAL.parse(`BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body}\r\nEND:VCALENDAR`); return true; } catch (e) { logOnce('blk' + short(e.message, 60), `calendar: skipped an unreadable ${what}: ${short(e.message)}`); return false; }
  };
  const zones = (text.match(/BEGIN:VTIMEZONE[\s\S]*?END:VTIMEZONE/g) || []).filter((z) => reads(z, 'time zone definition')).join('\r\n');
  const blocks = text.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) || [];
  const good = blocks.filter((block) => reads(zones + '\r\n' + block, 'event'));
  if (!good.length && blocks.length) throw new Error('calendar feed could not be read');
  return `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${zones}\r\n${good.join('\r\n')}\r\nEND:VCALENDAR`;
}

// Milliseconds for a parsed time. A time with a VTIMEZONE (or UTC) converts exactly. A "floating" time, or one whose TZID has no
// VTIMEZONE block in the feed, comes back from the parser as floating wall-clock time; it is read in its TZID if that is a known
// IANA/Windows zone name, otherwise in America/Chicago, never in the server's own zone.
function instant(t, comp, prop) {
  if (t.zone !== ICAL.Timezone.localTimezone) return t.toJSDate().getTime();
  const p = comp.getFirstProperty(prop) || comp.getFirstProperty('dtstart');
  const tzid = p && p.getParameter('tzid');
  if (tzid && !knownZone(tzid)) logOnce('tz:' + tzid, `calendar: unknown time zone "${short(tzid, 40)}" read as America/Chicago`);
  return wallToUtc(t.year, t.month, t.day, t.hour, t.minute, t.second, zoneFor(tzid));
}

function shape(h, calName) {
  const allDay = h.s.isDate;
  const start = allDay ? dateStr(h.s) : new Date(instant(h.s, h.item.component, 'dtstart')).toISOString();
  const end = allDay ? dateStr(h.e) : new Date(instant(h.e, h.item.component, 'dtend')).toISOString(); // all-day end is exclusive, as in the iCal file
  const ok = allDay ? end > start : Date.parse(end) >= Date.parse(start);
  const out = {
    id: `${calName}:${h.item.uid}@${start}`,
    title: short(h.item.summary || '(No title)', 200),
    start,
    end: ok ? end : allDay ? addKey(start, 1) : start, // an end before the start (bad data) becomes a zero-length / one-day event
    allDay,
    location: short(h.item.location || '', 200),
    calendarName: calName,
    uid: h.item.uid, // with rid, what a calendar edit names (the id above is the instance's current start, which a moved instance changed)
  };
  if (h.r) out.rid = h.r.isDate ? dateStr(h.r) : new Date(instant(h.r, h.item.component, h.item.isRecurrenceException() ? 'recurrence-id' : 'dtstart')).toISOString(); // one of a repeating series: the start it was first given
  const notes = (h.item.description || '').trim();
  if (notes) out.notes = notes.slice(0, 500);
  return out;
}

// A daily or weekly series that began years ago would be walked occurrence by occurrence from its start (seconds of CPU for a few
// hundred series). Instead its anchor is moved forward by a whole number of intervals (days or weeks), which keeps the weekday and
// the INTERVAL alignment, to a week or more before the window. Series with COUNT are small, and monthly/yearly ones are cheap, so they
// are walked normally. Moved/edited instances and EXDATE/RDATE are unaffected (handled separately). A differential test proves this
// gives the same events as walking the whole series.
// ical.js never returns from next() for a MINUTELY/SECONDLY rule whose BYHOUR can't be reached: the clock only visits times of day
// that are start + j*gcd(step, 1 day), and none of them falls in a listed hour (e.g. every 1440 minutes from 00:00 with BYHOUR=9,14,22).
// A feed with one would stall the whole server, so such a series is skipped (it could never produce an event anyway).
function unreachableByHour(rr, s) {
  if (rr.freq !== 'MINUTELY' && rr.freq !== 'SECONDLY') return false;
  const hours = rr.getComponent('BYHOUR');
  if (!hours.length || rr.getComponent('BYMINUTE').length) return false; // ical.js expands BYMINUTE itself, so the clock can reach other minutes
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const g = gcd((rr.freq === 'MINUTELY' ? 60 : 1) * (rr.interval || 1), 86400);
  const at = s.hour * 3600 + s.minute * 60 + s.second;
  return !hours.some((h) => { const lo = h * 3600; return ((at - lo) % g + g) % g < 3600; });
}

function fastStart(ev, fromKey, dur) {
  const rr = ev.component.getFirstPropertyValue('rrule');
  const sub = { HOURLY: 3600, MINUTELY: 60, SECONDLY: 1 }[rr && rr.freq];
  if (sub && !rr.count) { // sub-daily: jump a whole number of intervals (clock fields, as ical.js steps them) to a day before the window
    const s = ev.startDate, step = sub * (rr.interval || 1);
    const [y, m, d] = addKey(fromKey, -(1 + Math.ceil(dur / 864e5)) - 1).split('-').map(Number); // extra day covers the zone difference
    const k = Math.floor((Date.UTC(y, m - 1, d) - Date.UTC(s.year, s.month - 1, s.day, s.hour, s.minute, s.second)) / 1000 / step) - 1;
    if (k <= 0) return undefined;
    const t = s.clone();
    t.adjust(0, 0, 0, k * step);
    return t;
  }
  if (!rr || rr.count || (rr.freq !== 'DAILY' && rr.freq !== 'WEEKLY')) return undefined;
  const step = (rr.freq === 'DAILY' ? 1 : 7) * (rr.interval || 1);
  const s = ev.startDate;
  const [y, m, d] = addKey(fromKey, -(7 + Math.ceil(dur / 864e5))).split('-').map(Number);
  const k = Math.floor(Math.floor((Date.UTC(y, m - 1, d) - Date.UTC(s.year, s.month - 1, s.day)) / 864e5) / step) - 1;
  if (k <= 0) return undefined;
  const t = s.clone();
  t.adjust(k * step, 0, 0, 0);
  return t;
}

// a RECURRENCE-ID may be written in another zone than the series (e.g. UTC); compare occurrences as UTC instants
const ridKey = (t) => t.convertToZone(ICAL.Timezone.utcTimezone).toString();
const cancelled = (item) => item.component.getFirstPropertyValue('status') === 'CANCELLED';

// Is a shaped event on any of the dates fromKey..toKey?
function overlaps(o, fromKey, toKey) {
  if (o.allDay) return o.start <= toKey && o.end > fromKey;
  const from = dayStart(fromKey), to = dayStart(addKey(toKey, 1));
  return Date.parse(o.start) < to && (Date.parse(o.end) > from || Date.parse(o.start) >= from);
}

// Events overlapping the Chicago dates fromKey..toKey (inclusive), recurring series expanded.
export function expand(events, fromKey, toKey, calName, opts = {}) {
  const from = dayStart(fromKey), to = dayStart(addKey(toKey, 1));
  const out = [];
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (opts.skip && opts.skip.has(uidOf(ev.component))) continue;
    if (opts.onEach) opts.onEach(i);
    try {
    if (cancelled(ev)) continue;
    const hits = [];
    if (ev.isRecurring()) {
      // edited/moved instances by the UTC instant they replace; ical.js only matches them when written in the series' zone or UTC
      const moved = new Map(Object.values(ev.exceptions || {}).map((x) => [ridKey(x.recurrenceId), x]));
      const dur = (ev.duration && ev.duration.toSeconds() * 1000) || 0;
      const rr = ev.component.getFirstPropertyValue('rrule');
      const until = rr && rr.until ? rr.until.toJSDate().getTime() : null;
      // A series that ended before the window has nothing to expand; its moved instances are picked up below.
      if (rr && unreachableByHour(rr, ev.startDate)) logOnce('byhour:' + uidOf(ev.component), `calendar: skipped series ${uidOf(ev.component)}: its BYHOUR can never match`);
      else if (until === null || until >= from - dur - 864e5) {
        const it = ev.iterator(opts.full ? undefined : fastStart(ev, fromKey, dur)); // opts.full: walk from the start (tests compare the two)
        let next, n = 0;
        while ((next = it.next())) {
          const ms = next.toJSDate().getTime();
          if (ms > to + 864e5) break; // a day of slack for zones; moved instances are added below on their own dates, so none are lost past the window
          if (++n > MAX_ITER) { logOnce('iter:' + uidOf(ev.component), `calendar: stopped expanding series ${uidOf(ev.component)} after ${MAX_ITER} occurrences`); break; }
          if (ms < from - dur - 864e5) continue; // long before the window: skip without building the occurrence (cheap)
          if (hits.length >= MAX_HITS) { logOnce('hits:' + uidOf(ev.component), `calendar: series ${uidOf(ev.component)} produced more than ${MAX_HITS} events in one window; the rest were dropped`); break; }
          // listed below, once; ical.js also matches an override by wall-clock time alone (next.toString()), so skip that slot too
          if (moved.has(ridKey(next)) || next.toString() in ev.exceptions) continue;
          const d = ev.getOccurrenceDetails(next);
          hits.push({ s: d.startDate, e: d.endDate, item: d.item, r: next });
        }
      }
      // Edited/moved instances are checked on their own dates: one can land in the window from a slot far outside it.
      moved.forEach((x) => hits.push({ s: x.startDate, e: x.endDate, item: x, r: x.recurrenceId }));
    } else hits.push({ s: ev.startDate, e: ev.endDate, item: ev });
    for (const h of hits) {
      if (cancelled(h.item)) continue; // a single cancelled instance of a series
      const o = shape(h, calName);
      if (overlaps(o, fromKey, toKey)) out.push(o);
    }
    } catch (e) { logOnce('exp:' + uidOf(ev.component) + e.message, `calendar: skipped event ${uidOf(ev.component)} while expanding: ${short(e.message)}`); }
  }
  out.sort((a, b) => (a.allDay === b.allDay ? Date.parse(a.start) - Date.parse(b.start) : a.allDay ? -1 : 1)); // before cutting, so the earliest are kept
  if (out.length > MAX_OUT) { logOnce('out:' + calName, `calendar: "${short(calName, 40)}" has more than ${MAX_OUT} events in one window; the latest were dropped`); out.length = MAX_OUT; }
  return out;
}

// ical.js can loop forever on a rule that never matches (e.g. MINUTELY;BYMONTHDAY=31;BYMONTH=2), and a sync loop cannot be interrupted
// from inside. So a window is expanded in a worker thread (calendar-worker.js) that is killed after timeoutMs; the series it was
// working on (more than timeoutMs on that one series) is dropped (remembered in `dropped`, which the caller keeps per feed) and the window is expanded again without it.
const WORKER = new URL('./calendar-worker.js', import.meta.url);
function runWorker(text, fromKey, toKey, calName, skip, timeoutMs) {
  return new Promise((resolve, reject) => {
    const slot = new Int32Array(new SharedArrayBuffer(4)); // 1 + index of the series the worker is on; 0 while still parsing
    const w = new Worker(WORKER, { workerData: { text, fromKey, toKey, calName, skip: [...skip], slot } });
    let uids = [], parsed = false, done = false, last = 0, since = Date.now();
    const end = (fn) => (v) => { if (done) return; done = true; clearInterval(t); w.terminate(); fn(v); };
    // The limit is per series: the time the worker has stayed on one series, not the whole window. Worker start and the parse get 5x, since a big feed parses slowly on a small machine.
    const t = setInterval(() => {
      const i = Atomics.load(slot, 0);
      if (i !== last) { last = i; since = Date.now(); } else if (Date.now() - since >= (parsed ? timeoutMs : timeoutMs * 5)) end(() => resolve({ hung: i > 0 ? uids[i - 1] ?? null : null }))();
    }, Math.max(10, Math.min(100, timeoutMs / 4)));
    w.on('message', (m) => { if (typeof m.warn === 'string') logOnce('w:' + m.warn, m.warn); else if (m.uids) { uids = m.uids; parsed = true; since = Date.now(); } else end(resolve)({ out: m.out }); });
    w.on('error', end((e) => reject(new Error(short(e && e.message || e)))));
    w.on('exit', end(() => reject(new Error('calendar expansion stopped unexpectedly'))));
  });
}
export async function expandBounded(text, fromKey, toKey, calName, { timeoutMs = 3000, dropped = new Set() } = {}) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const r = await runWorker(text, fromKey, toKey, calName, dropped, timeoutMs);
    if (r.out) return r.out;
    if (r.hung == null) throw new Error(`calendar expansion took longer than ${timeoutMs} ms`);
    dropped.add(r.hung);
    logOnce('hang:' + r.hung, `calendar: dropped series ${r.hung}, expanding it took longer than ${timeoutMs} ms`);
  }
  throw new Error('calendar expansion kept timing out');
}

// One configured calendar: fetched every 5 minutes, last good copy served if Google is unreachable.
// Expanded windows are remembered until the feed is refetched, so repeated requests don't re-expand every series.
const GOOD_MAX_MS = 24 * 3600e3;
export function calendarSource({ name, url, maxBytes = 5_000_000, timeoutMs, failMs = 30_000 }) {
  const feed = cached(5 * 60_000, async () => {
    const text = (await getText(url, 'calendar', maxBytes)).replace(/^\uFEFF/, '');
    // a web page here means the wrong link was copied (e.g. the "add calendar" link instead of the secret iCal address)
    if (!text.trimStart().startsWith('BEGIN:VCALENDAR')) throw new Error(`calendar "${name}" did not return iCal data (is ICAL_URLS the "Secret address in iCal format", ending in basic.ics?)`);
    // reject an unreadable feed here, so the last good copy is served. In a worker (no window: parse only), as a big feed would stall requests
    await expandBounded(text, null, null, name, { timeoutMs });
    return text;
  });
  let parsed = null, dropped = new Set();
  const memo = new Map(), good = new Map(); // good: window -> last events that expanded, kept across refetches (at most 20 windows)
  let lastAt = null; // when the events last served (any window) were fetched: the age to show once nothing can be served
  const read = async (fromKey, toKey) => {
    const r = await feed();
    if (r.value !== parsed) { parsed = r.value; memo.clear(); dropped = new Set(); }
    const k = fromKey + '|' + toKey;
    if (!memo.has(k)) {
      if (memo.size >= 20) memo.delete(memo.keys().next().value);
      // the promise is stored, so concurrent requests share one worker; a failure is kept for failMs, then retried
      // partial: a series was dropped by the time this window finished, so its events may be missing (a window finished before the drop is complete)
      const m = memo, d = dropped, p = expandBounded(r.value, fromKey, toKey, name, { timeoutMs, dropped }).then((events) => ({ events, partial: d.size > 0 }));
      m.set(k, p);
      p.catch(() => setTimeout(() => { if (m.get(k) === p) m.delete(k); }, failMs).unref()); // a failure is remembered briefly: retrying at once would just burn the same time again
    }
    try {
      const { events, partial } = await memo.get(k);
      good.delete(k); good.set(k, { events, partial, at: r.at });
      if (good.size > 20) good.delete(good.keys().next().value);
      lastAt = Math.max(lastAt || 0, r.at);
      return { events, stale: r.stale, partial, at: r.at };
    } catch (err) {
      const g = good.get(k);
      if (!g || Date.now() - g.at > GOOD_MAX_MS) throw err; // too old to show as if it were the calendar
      return { events: g.events, stale: true, partial: g.partial, at: g.at };
    }
  };
  // A one-day ask (the Day view) reads its Sunday-Saturday week, so the other six days need no new worker and parse.
  // shortcut: MAX_HITS and MAX_OUT then apply to the week; a series repeating about every 11 minutes or less could lose later days.
  const source = async (fromKey, toKey) => {
    if (fromKey !== toKey) return read(fromKey, toKey);
    const sunday = addKey(fromKey, -new Date(fromKey).getUTCDay());
    const r = await read(sunday, addKey(sunday, 6));
    return { ...r, events: r.events.filter((e) => overlaps(e, fromKey, toKey)) };
  };
  source.refresh = feed.reset; // after a calendar edit: the next read fetches the feed again
  source.lastAt = () => lastAt;
  return source;
}
