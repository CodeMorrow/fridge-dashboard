// Calendar edits behind /api/events: in-memory sample events, or Google Calendar. Same interface either way.
// An event is named by { calendar, uid, rid }: its feed name, its iCal UID and, for one of a repeating series, the start it was first
// given (calendar-ics.js shape). scope "one" changes only that instance, "all" the whole series; a one-off event ignores scope.
import { apiError } from './adapters/todoist.js';
import { keyOf, addKey, hourMinOf, wallToUtc } from './tz.js';

const ZONE = 'America/Chicago';
const dayOf = (v) => (v.length === 10 ? v : keyOf(Date.parse(v)));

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
    async update(ref, v) { Object.assign(find(ref), fields(v)); },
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
      throw apiError(e.status === 404 || e.status === 410 ? 404 : 502, e.status === 404 || e.status === 410 ? 'no such event' : 'google: ' + e.message);
    } finally { refresh(); } // even a failed call may have taken effect
  };
  const refuse = (msg) => Object.assign(apiError(400, msg), { ours: true });
  // Patch merges nested objects, so the other kind of time is cleared explicitly (all day <-> timed).
  const when = (allDay, s, e) => (allDay
    ? { start: { date: s, dateTime: null, timeZone: null }, end: { date: e, dateTime: null, timeZone: null } }
    : { start: { date: null, dateTime: new Date(s).toISOString(), timeZone: ZONE }, end: { date: null, dateTime: new Date(e).toISOString(), timeZone: ZONE } });

  const sameTime = (a, b) => (a.date || null) === (b.date || null) && (a.dateTime ? Date.parse(a.dateTime) : null) === (b.dateTime ? Date.parse(b.dateTime) : null);

  async function target(ref, scope) {
    const items = await g.byUid(idOf(ref.calendar), ref.uid);
    const master = items.find((x) => !x.recurringEventId);
    if (!master) throw apiError(404, 'no such event');
    if (!master.recurrence) return { ev: master };
    if (scope === 'all') return { ev: master, series: true };
    if (scope !== 'one' || !ref.rid) throw refuse('a repeating event needs scope "one" (with rid) or "all"');
    const ev = await g.instance(idOf(ref.calendar), master.id, ref.rid);
    if (!ev) throw apiError(404, 'no such event');
    return { ev, one: true };
  }

  return {
    names,
    add: (v) => wrap(() => g.insert(idOf(v.calendar), { summary: v.title, ...when(v.allDay, v.start, v.end) })),
    update: (ref, v, scope) => wrap(async () => {
      const { ev, series, one } = await target(ref, scope);
      let body = { summary: v.title, ...when(v.allDay, v.start, v.end) };
      if (series) {
        // The whole series keeps its own first day; only the time of day, length and title change. Moving every instance to another
        // weekday would also need the rule rewritten, so that is refused (the page offers "Just this one" instead).
        if (!ref.rid || dayOf(v.start) !== dayOf(ref.rid)) throw refuse('a whole series can change its time, not its day');
        const first = ev.start.date || keyOf(Date.parse(ev.start.dateTime));
        if (v.allDay) body = { summary: v.title, ...when(true, first, addKey(first, Math.round((Date.parse(v.end) - Date.parse(v.start)) / 864e5))) };
        else {
          const [y, m, d] = first.split('-').map(Number), [hh, mm] = hourMinOf(Date.parse(v.start));
          const s = wallToUtc(y, m, d, hh, mm, 0, ZONE);
          body = { summary: v.title, ...when(false, s, s + Date.parse(v.end) - Date.parse(v.start)) };
        }
        // Google resets every single-day edit and brings back deleted days when a series' times are sent (even unchanged ones):
        // so they go only when they changed. The page warns before saving a change of time to a whole series.
        if (sameTime(body.start, ev.start) && sameTime(body.end, ev.end)) body = { summary: v.title };
      }
      if (one && v.calendar !== ref.calendar) throw refuse('one instance of a repeating event cannot move to another person');
      await g.patch(idOf(ref.calendar), ev.id, body);
      if (v.calendar !== ref.calendar) await g.move(idOf(ref.calendar), ev.id, idOf(v.calendar)).catch((e) => { throw apiError(e.status, 'the change was saved but the event could not move to ' + v.calendar + ': ' + e.message); });
    }),
    remove: (ref, scope) => wrap(async () => { const { ev } = await target(ref, scope); await g.remove(idOf(ref.calendar), ev.id); }),
  };
}
