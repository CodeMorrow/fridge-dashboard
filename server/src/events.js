import { randomUUID } from 'node:crypto';
import { logProblem } from './log.js';
// Calendar edits behind /api/events: in-memory sample events, or Google Calendar. Same interface either way.
// An event is named by { calendar, uid, rid }: its feed name, its iCal UID and, for one of a repeating series, the start it was first
// given (calendar-ics.js shape). scope "one" changes only that instance, "all" the whole series; a one-off event ignores scope; no scope with a rid means "one".
import { apiError } from './adapters/todoist.js';
import { keyOf, addKey, hourMinOf, wallToUtc } from './tz.js';

const ZONE = 'America/Chicago';
const dayOf = (v) => (v.length === 10 ? v : keyOf(Date.parse(v)));
// Wall-clock start and end, or an all-day length: what the page compares (sheets.js timeKey) before it warns about a new time for a series.
const timeKey = (s, e) => {
  const days = (Date.parse(dayOf(e)) - Date.parse(dayOf(s))) / 864e5;
  return s.length === 10 ? 'day' + days : [hourMinOf(Date.parse(s)), hourMinOf(Date.parse(e)), days].join();
};

// The sample week has no repeating events, so scope is ignored here. Edits change the array the sample calendar is read from.
export function createMockEvents(calendar, names) {
  const seed = calendar.events.map((e) => ({ uid: e.id, ...e })); // sample events are named by their id, like a feed's UID
  let seq = 1;
  calendar.events = structuredClone(seed);
  const find = (ref) => { const e = calendar.events.find((x) => x.calendarName === ref.calendar && x.uid === ref.uid); if (!e) throw apiError(404, 'no such event'); return e; };
  const fields = (v) => ({ title: v.title, allDay: v.allDay, start: v.start, end: v.end, calendarName: v.calendar });
  return {
    names,
    reset() { calendar.events = structuredClone(seed); seq = 1; },
    async add(v) { calendar.events.push({ id: 'new' + seq, uid: 'new' + seq++, location: '', ...fields(v) }); },
    async update(ref, v) { const e = find(ref), was = { ...e }; Object.assign(e, fields({ title: e.title, ...v })); return async () => { Object.assign(e, was); }; },
    async remove(ref) { calendar.events.splice(calendar.events.indexOf(find(ref)), 1); },
  };
}

// ids: feed name -> Google calendar ID. refresh(): re-read the feeds, so the screen catches up after a write (the iCal feed can lag the API).
export function createGoogleEvents(g, ids, names, refresh = () => {}) {
  const idOf = (name) => ids.get(name);
  // a missing event is a 404, a refusal we caused is a 400, anything else is "bad gateway" (the page shows a toast)
  const wrap = async (fn) => {
    try { return await fn(); } catch (e) {
      if (e.status === 400 && e.ours) throw e;
      throw Object.assign(apiError(e.status === 404 || e.status === 410 ? 404 : 502, e.status === 404 || e.status === 410 ? 'no such event' : 'google: ' + e.message), e.undo ? { undo: e.undo } : {});
    } finally { refresh(); } // even a failed call may have taken effect
  };
  const refuse = (msg) => Object.assign(apiError(400, msg), { ours: true });
  // Patch merges nested objects, so the other kind of time is cleared explicitly (all day <-> timed).
  const when = (allDay, s, e) => (allDay
    ? { start: { date: s, dateTime: null, timeZone: null }, end: { date: e, dateTime: null, timeZone: null } }
    : { start: { date: null, dateTime: new Date(s).toISOString(), timeZone: ZONE }, end: { date: null, dateTime: new Date(e).toISOString(), timeZone: ZONE } });

  async function target(ref, scope) {
    const items = await g.byUid(idOf(ref.calendar), ref.uid);
    const master = items.find((x) => !x.recurringEventId);
    if (!master) throw apiError(404, 'no such event');
    if (!master.recurrence) return { ev: master };
    if (scope === 'all') return { ev: master, series: true };
    // no scope with a rid means that day: the page sends null when a shared event's main copy is a one-off (data.js foldShared)
    if (!ref.rid) throw refuse('a repeating event needs scope "one" (with rid) or "all"');
    const ev = await g.instance(idOf(ref.calendar), master.id, ref.rid);
    if (!ev) throw apiError(404, 'no such event');
    return { ev, one: true };
  }

  return {
    names,
    // The event id is ours (Google takes hex), so after a lost reply a second try meets the first copy (409) instead of adding another.
    add: (v) => wrap(async () => {
      const body = { id: randomUUID().replace(/-/g, ''), summary: v.title, ...when(v.allDay, v.start, v.end) };
      try { await g.insert(idOf(v.calendar), body); } catch (e) {
        if (e.status && e.status < 500) throw e; // a clear refusal: nothing was added
        await g.insert(idOf(v.calendar), body).catch((x) => { if (x.status !== 409) throw x; });
      }
    }),
    update: (ref, v, scope) => wrap(async () => {
      const { ev, series, one } = await target(ref, scope);
      let body = { summary: v.title, ...when(v.allDay, v.start, v.end) };
      if (series) {
        // The whole series keeps its own first day; only the time of day, length and title change. Moving every instance to another
        // weekday would also need the rule rewritten, so that is refused (the page offers "Just this one" instead).
        if (!ref.rid || dayOf(v.start) !== dayOf(ref.rid)) throw refuse('a whole series can change its time, not its day');
        // Compared with the tapped day as it is now, which fills the form: it may have been moved by itself, so it can differ from the series.
        // No such day any more (an earlier try already moved the series): the series itself.
        const cur = await g.instance(idOf(ref.calendar), ev.id, ref.rid) || ev;
        const first = ev.start.date || keyOf(Date.parse(ev.start.dateTime));
        if (v.allDay) body = { summary: v.title, ...when(true, first, addKey(first, Math.round((Date.parse(v.end) - Date.parse(v.start)) / 864e5))) };
        else {
          const [y, m, d] = first.split('-').map(Number), [hh, mm] = hourMinOf(Date.parse(v.start));
          const s = wallToUtc(y, m, d, hh, mm, 0, ZONE);
          body = { summary: v.title, ...when(false, s, s + Date.parse(v.end) - Date.parse(v.start)) };
        }
        // Google resets every single-day edit and brings back deleted days when a series' times are sent (even unchanged ones):
        // so they go only when they changed. The page warns before saving a change of time to a whole series.
        if (timeKey(v.start, v.end) === timeKey(cur.start.date || cur.start.dateTime, cur.end.date || cur.end.dateTime)) body = { summary: v.title };
      }
      if (one && v.calendar !== ref.calendar) throw refuse('one instance of a repeating event cannot move to another person');
      // Puts back what this patch changes (and only that: sending a series' times resets its single-day edits). Used when another
      // copy of a shared event fails, so the copies keep matching instead of showing twice (updateCopies). A failed patch may still
      // have taken effect, so its error carries the undo too.
      const back = { summary: ev.summary ?? '' };
      if (body.start) for (const k of ['start', 'end']) back[k] = { date: null, dateTime: null, timeZone: null, ...ev[k] };
      const undoOn = (name) => () => wrap(() => g.patch(idOf(name), ev.id, back));
      const undo = undoOn(ref.calendar);
      try { await g.patch(idOf(ref.calendar), ev.id, body); } catch (e) { e.undo = undo; throw e; }
      if (v.calendar === ref.calendar) return undo;
      // a failed move puts the patch back, so "didn't answer, try again" is true: nothing changed. If the put-back fails too, the edit
      // stays on the old calendar (the page shows its own copy rolled back until the feed catches up); Try again then finishes it
      // (the same patch, then the move). A move that landed anyway logs a 404 here.
      try { await g.move(idOf(ref.calendar), ev.id, idOf(v.calendar)); } catch (e) { await undo().catch((x) => logProblem('calendar undo after a failed move', x)); throw e; }
      return undoOn(v.calendar); // the event lives on the new calendar now
    }),
    remove: (ref, scope) => wrap(async () => { const { ev } = await target(ref, scope); await g.remove(idOf(ref.calendar), ev.id); }),
  };
}

// Every copy of a shared event, as one change. Edits: if a copy fails, the copies already changed are put back (else they stop
// matching and the event shows twice). Deletes: every copy is tried, then the first failure is reported (what is left still folds).
export async function updateCopies(events, refs, v, scope) {
  const undos = [];
  try {
    for (const r of refs) undos.push(await events.update(r, { ...v, calendar: r === refs[0] ? v.calendar : r.calendar }, scope));
  } catch (e) {
    if (e.undo) undos.push(e.undo); // the failed copy may have changed anyway
    for (const u of undos.reverse()) if (u) await u().catch((x) => logProblem('calendar undo (copies may now differ)', x)); // best effort: the error that matters is the first one
    throw e;
  }
}
export async function removeCopies(events, refs, scope) {
  const r = await Promise.allSettled(refs.map((x) => events.remove(x, scope)));
  const bad = r.filter((x) => x.status === 'rejected');
  if (bad.length && (bad.length === r.length || bad.some((x) => x.reason.status !== 404))) throw bad.find((x) => x.reason.status !== 404)?.reason || bad[0].reason; // a copy already gone is deleted

}
