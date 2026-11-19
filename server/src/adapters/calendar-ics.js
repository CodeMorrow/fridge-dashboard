// Google Calendar "secret address in iCal format" (read only). The URL is a credential: never log it or put it in an error message.
import ICAL from 'ical.js';
import { addKey, dayStart, wallToUtc, zoneFor, knownZone } from '../tz.js';
import { cached } from '../cache.js';

const pad = (n) => String(n).padStart(2, '0');
const dateStr = (t) => `${t.year}-${pad(t.month)}-${pad(t.day)}`;
const MAX_HITS = 1000; // events one series may add to one window (a FREQ=SECONDLY rule would otherwise emit hundreds of thousands)
const MAX_OUT = 5000; // and events returned for one window in total
const MAX_ITER = 200_000; // a daily series for 500 years; far beyond real data, only stops a runaway rule
// Problems in a feed repeat on every refresh; say each one once. Messages are cut short (parser errors can echo a whole bad line).
const logged = new Set();
const short = (s, n = 120) => String(s).replace(/\s+/g, ' ').slice(0, n);
function logOnce(key, msg) {
  if (logged.size > 500) logged.clear();
  if (!logged.has(key)) { logged.add(key); console.warn(short(msg, 200)); }
}
export const resetLogOnce = () => logged.clear(); // tests only
const uidOf = (comp) => short(comp.getFirstPropertyValue('uid') || '?', 60);

// One unreadable event (bad date, bad rule, no start) must never take the rest of the calendar with it.
export function parseIcs(text) {
  text = text.replace(/^\uFEFF/, ''); // a UTF-8 byte-order mark would make the parser fail on the first line
  let root;
  try { root = new ICAL.Component(ICAL.parse(text)); } catch (e) { return parseIcs(dropUnreadable(text)); } // some event has text the parser rejects
  root.getAllSubcomponents('vtimezone').forEach((z) => { try { ICAL.TimezoneService.register(z); } catch (e) { logOnce('vtz', `calendar: a time zone definition was ignored: ${short(e.message)}`); } });
  const masters = [], byUid = {}, lone = [], exceptions = [];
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

// The parser rejected the file as a whole. Parse each VEVENT block on its own (with the file's time zones) and keep the ones that read.
function dropUnreadable(text) {
  const zones = (text.match(/BEGIN:VTIMEZONE[\s\S]*?END:VTIMEZONE/g) || []).join('\r\n');
  const wrap = (body) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${zones}\r\n${body}\r\nEND:VCALENDAR`;
  let bad = 0;
  const good = (text.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g) || []).filter((block) => {
    try { ICAL.parse(wrap(block)); return true; } catch (e) { bad++; logOnce('blk' + short(e.message, 60), `calendar: skipped an unreadable event: ${short(e.message)}`); return false; }
  });
  if (!good.length && bad) throw new Error('calendar feed could not be read');
  return wrap(good.join('\r\n'));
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
  };
  const notes = (h.item.description || '').trim();
  if (notes) out.notes = notes.slice(0, 500);
  return out;
}

// A daily or weekly series that began years ago would be walked occurrence by occurrence from its start (seconds of CPU for a few
// hundred series). Instead its anchor is moved forward by a whole number of intervals (days or weeks), which keeps the weekday and
// the INTERVAL alignment, to a week or more before the window. Series with COUNT are small, and monthly/yearly ones are cheap, so they
// are walked normally. Moved/edited instances and EXDATE/RDATE are unaffected (handled separately). A differential test proves this
// gives the same events as walking the whole series.
function fastStart(ev, fromKey, dur) {
  const rr = ev.component.getFirstPropertyValue('rrule');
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

const cancelled = (item) => item.component.getFirstPropertyValue('status') === 'CANCELLED';

// Events overlapping the Chicago dates fromKey..toKey (inclusive), recurring series expanded.
export function expand(events, fromKey, toKey, calName, opts = {}) {
  const from = dayStart(fromKey), to = dayStart(addKey(toKey, 1));
  const out = [];
  for (const ev of events) {
    try {
    if (cancelled(ev)) continue;
    const hits = [];
    const seenRid = new Set(); // occurrence ids already listed, so a moved instance is never listed twice
    if (ev.isRecurring()) {
      const dur = (ev.duration && ev.duration.toSeconds() * 1000) || 0;
      const rr = ev.component.getFirstPropertyValue('rrule');
      const until = rr && rr.until ? rr.until.toJSDate().getTime() : null;
      // A series that ended before the window has nothing to expand; its moved instances are picked up below.
      if (until === null || until >= from - dur - 864e5) {
        const it = ev.iterator(opts.full ? undefined : fastStart(ev, fromKey, dur)); // opts.full: walk from the start (tests compare the two)
        let next, n = 0;
        while ((next = it.next())) {
          const ms = next.toJSDate().getTime();
          if (ms > to + 30 * 864e5) break;
          if (++n > MAX_ITER) { logOnce('iter:' + uidOf(ev.component), `calendar: stopped expanding series ${uidOf(ev.component)} after ${MAX_ITER} occurrences`); break; }
          if (ms < from - dur - 864e5) continue; // long before the window: skip without building the occurrence (cheap)
          if (hits.length >= MAX_HITS) { logOnce('hits:' + uidOf(ev.component), `calendar: series ${uidOf(ev.component)} produced more than ${MAX_HITS} events in one window; the rest were dropped`); break; }
          const d = ev.getOccurrenceDetails(next);
          seenRid.add(String(d.recurrenceId || next));
          hits.push({ s: d.startDate, e: d.endDate, item: d.item });
        }
      }
      // Edited/moved instances are checked on their own dates: one can land in the window from a slot far outside it.
      Object.keys(ev.exceptions || {}).forEach((k) => {
        const x = ev.exceptions[k];
        if (!seenRid.has(String(x.recurrenceId))) { seenRid.add(String(x.recurrenceId)); hits.push({ s: x.startDate, e: x.endDate, item: x }); }
      });
    } else hits.push({ s: ev.startDate, e: ev.endDate, item: ev });
    for (const h of hits) {
      if (cancelled(h.item)) continue; // a single cancelled instance of a series
      const o = shape(h, calName);
      const hit = o.allDay ? o.start <= toKey && o.end > fromKey : Date.parse(o.start) < to && (Date.parse(o.end) > from || Date.parse(o.start) >= from);
      if (hit) out.push(o);
    }
    } catch (e) { logOnce('exp:' + uidOf(ev.component) + e.message, `calendar: skipped event ${uidOf(ev.component)} while expanding: ${short(e.message)}`); }
  }
  if (out.length > MAX_OUT) { logOnce('out:' + calName, `calendar: "${short(calName, 40)}" has more than ${MAX_OUT} events in one window; the rest were dropped`); out.length = MAX_OUT; }
  return out.sort((a, b) => (a.allDay === b.allDay ? Date.parse(a.start) - Date.parse(b.start) : a.allDay ? -1 : 1));
}

// Reads a response body but stops (and cancels the download) once it passes maxBytes, so a huge or endless feed can't fill memory.
async function readCapped(res, maxBytes) {
  const tooBig = () => new Error('calendar feed too large');
  if (Number(res.headers.get('content-length')) > maxBytes) throw tooBig();
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) { await reader.cancel(); throw tooBig(); }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// One configured calendar: fetched every 5 minutes, last good copy served if Google is unreachable.
// Expanded windows are remembered until the feed is refetched, so repeated requests don't re-expand every series.
export function calendarSource({ name, url, maxBytes = 5_000_000 }) {
  const feed = cached(5 * 60_000, async () => {
    let res;
    try { res = await fetch(url, { signal: AbortSignal.timeout(10_000) }); } catch { throw new Error('calendar fetch failed'); }
    if (!res.ok) throw new Error('calendar HTTP ' + res.status);
    const text = (await readCapped(res, maxBytes)).replace(/^\uFEFF/, '');
    // a web page here means the wrong link was copied (e.g. the "add calendar" link instead of the secret iCal address)
    if (!text.trimStart().startsWith('BEGIN:VCALENDAR')) throw new Error(`calendar "${name}" did not return iCal data (is ICAL_URLS the "Secret address in iCal format", ending in basic.ics?)`);
    return parseIcs(text);
  });
  let parsed = null;
  const memo = new Map();
  return async (fromKey, toKey) => {
    const r = await feed();
    if (r.value !== parsed) { parsed = r.value; memo.clear(); }
    const k = fromKey + '|' + toKey;
    if (!memo.has(k)) {
      if (memo.size >= 20) memo.delete(memo.keys().next().value);
      memo.set(k, expand(r.value, fromKey, toKey, name));
    }
    return { events: memo.get(k), stale: r.stale };
  };
}
