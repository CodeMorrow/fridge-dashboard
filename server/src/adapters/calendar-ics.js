// Google Calendar "secret address in iCal format" (read only). The URL is a credential: never log it or put it in an error message.
import ICAL from 'ical.js';
import { addKey, dayStart } from '../tz.js';
import { cached } from '../cache.js';

const pad = (n) => String(n).padStart(2, '0');
const dateStr = (t) => `${t.year}-${pad(t.month)}-${pad(t.day)}`;

// shortcut: a TZID with no VTIMEZONE block in the feed is read as floating time (UTC here). Google feeds include the
// VTIMEZONE blocks, so this is fine until a real feed proves otherwise.
export function parseIcs(text) {
  const root = new ICAL.Component(ICAL.parse(text));
  root.getAllSubcomponents('vtimezone').forEach((z) => ICAL.TimezoneService.register(z));
  const masters = {}, lone = [], exceptions = [];
  root.getAllSubcomponents('vevent').forEach((c) => {
    const ev = new ICAL.Event(c);
    if (ev.isRecurrenceException()) exceptions.push(ev); else masters[ev.uid] = ev;
  });
  // moved / edited single instances attach to their series; an orphan exception is shown on its own
  exceptions.forEach((ex) => { if (masters[ex.uid]) masters[ex.uid].relateException(ex); else lone.push(ex); });
  return Object.keys(masters).map((k) => masters[k]).concat(lone);
}

function shape(h, calName) {
  const allDay = h.s.isDate;
  const start = allDay ? dateStr(h.s) : h.s.toJSDate().toISOString();
  const end = allDay ? dateStr(h.e) : h.e.toJSDate().toISOString(); // all-day end is exclusive, as in the iCal file
  const out = { id: h.item.uid + '@' + start, title: h.item.summary || '(No title)', start, end, allDay, location: h.item.location || '', calendarName: calName };
  const notes = (h.item.description || '').trim();
  if (notes) out.notes = notes.slice(0, 500);
  return out;
}

// Events overlapping the Chicago dates fromKey..toKey (inclusive), recurring series expanded.
export function expand(events, fromKey, toKey, calName) {
  const from = dayStart(fromKey), to = dayStart(addKey(toKey, 1));
  const out = [];
  for (const ev of events) {
    if (ev.component.getFirstPropertyValue('status') === 'CANCELLED') continue;
    const hits = [];
    if (ev.isRecurring()) {
      const it = ev.iterator();
      let next, n = 0;
      // walk the series from its start; a moved instance can land up to 30 days from its original slot
      while ((next = it.next()) && n++ < 5000 && next.toJSDate().getTime() <= to + 30 * 864e5) {
        const d = ev.getOccurrenceDetails(next);
        hits.push({ s: d.startDate, e: d.endDate, item: d.item });
      }
    } else hits.push({ s: ev.startDate, e: ev.endDate, item: ev });
    for (const h of hits) {
      const o = shape(h, calName);
      const hit = o.allDay ? o.start <= toKey && o.end > fromKey : Date.parse(o.start) < to && (Date.parse(o.end) > from || Date.parse(o.start) >= from);
      if (hit) out.push(o);
    }
  }
  return out.sort((a, b) => (a.allDay === b.allDay ? Date.parse(a.start) - Date.parse(b.start) : a.allDay ? -1 : 1));
}

// One configured calendar: fetched every 5 minutes, last good copy served if Google is unreachable.
export function calendarSource({ name, url }) {
  const feed = cached(5 * 60_000, async () => {
    let res;
    try { res = await fetch(url, { signal: AbortSignal.timeout(10_000) }); } catch { throw new Error('calendar fetch failed'); }
    if (!res.ok) throw new Error('calendar HTTP ' + res.status);
    const text = await res.text();
    if (text.length > 5_000_000) throw new Error('calendar feed too large');
    // a web page here means the wrong link was copied (e.g. the "add calendar" link instead of the secret iCal address)
    if (!text.trimStart().startsWith('BEGIN:VCALENDAR')) throw new Error(`calendar "${name}" did not return iCal data (is ICAL_URLS the "Secret address in iCal format", ending in basic.ics?)`);
    return parseIcs(text);
  });
  return async (fromKey, toKey) => {
    const r = await feed();
    return { events: expand(r.value, fromKey, toKey, name), stale: r.stale };
  };
}
