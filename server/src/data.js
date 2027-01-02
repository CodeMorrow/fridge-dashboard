// Where the page's data comes from: live adapters when configured, the sample data otherwise.
import { cached } from './cache.js';
import { fetchWeather, EMPTY_WEATHER } from './adapters/weather.js';
import { calendarSource } from './adapters/calendar-ics.js';
import { fetchAlerts } from './adapters/nws.js';
import { logProblem, logOk } from './log.js';

const ALERTS_LATE_MS = 15 * 60_000;

// One event on several people's calendars (same title, start and end; each person's copy has its own UID) shows once:
// the first copy is kept, with every calendar it is on in `calendars` and the other copies' names in `also`; a missing location comes from a later copy and differing
// notes are joined (a "#countdown" tag in any copy still counts). Team games and copies in one calendar are left alone.
// `people` (lower-cased calendar names the frame can edit): if the first copy isn't one of theirs, a later copy that is becomes the
// one an edit or delete names, or a view-only feed listed first would take Edit and Delete away (sheets.js editable).
export function foldShared(events, people = new Set()) {
  const first = new Map(), out = [];
  for (const e of events) {
    const k = !e.team && [String(e.title || '').trim().toLowerCase(), e.allDay, Date.parse(e.start), Date.parse(e.end)].join('|');
    const f = k && first.get(k);
    if (!f) { if (k) first.set(k, e); out.push(e); continue; }
    const cals = f.calendars || [f.calendarName];
    if (cals.includes(e.calendarName)) { out.push(e); continue; }
    const notes = [f.notes, e.notes].filter((n, i, a) => n && a.indexOf(n) === i).join('\n\n');
    // `also` names the other copies, so an edit or delete on the frame reaches them all (index.js eventsRoute)
    const mine = (x) => people.has(String(x.calendarName).toLowerCase());
    const [main, other] = !mine(f) && mine(e) ? [e, f] : [f, e];
    const also = [...(f.also || []), { calendar: other.calendarName, uid: other.uid, rid: other.rid || null }];
    const m = { ...f, id: main.id, uid: main.uid, rid: main.rid, calendarName: main.calendarName, location: f.location || e.location, notes: notes || f.notes, calendars: [...cals, e.calendarName], also };
    out[out.indexOf(f)] = m; first.set(k, m);
  }
  return out;
}

export function createData(cfg, mock) {
  const status = { weather: cfg.weatherLive ? 'down' : 'mock', calendar: cfg.ical.length ? 'down' : 'mock', alerts: cfg.weatherLive ? 'down' : 'mock' };
  // when alerts were last read; until a first good read, the server's start, so a feed dead since a restart counts too
  let alertsGood = false, alertsAt = Date.now();
  const liveWeather = cfg.weatherLive ? cached(30 * 60_000, () => fetchWeather(cfg)) : null;
  // Read on a timer, not only when the page asks: cached() answers with the old value while it refreshes, which would add a poll or two
  // to a tornado warning. Logged here, since after one good read cached() swallows the failures.
  const liveAlerts = cfg.weatherLive ? cached(30_000, async () => {
    try {
      const a = await fetchAlerts(cfg);
      alertsGood = true; alertsAt = Date.now(); status.alerts = 'ok';
      logOk('weather alerts'); return a;
    } catch (err) { status.alerts = alertsGood ? 'stale' : 'down'; logProblem('weather alerts', err); throw err; }
  }) : null;
  if (liveAlerts) setInterval(() => liveAlerts().catch(() => {}), 60_000).unref();
  const sources = cfg.ical.map(calendarSource);

  return {
    status,
    live: cfg.weatherLive || sources.length > 0,
    refresh: () => sources.forEach((s) => s.refresh()),
    // no good alerts read for a while: a warning could be out and not showing
    alertsLate: () => !!liveAlerts && Date.now() - alertsAt > ALERTS_LATE_MS,
    // NWS weather alerts (US only). A failed read keeps the last answer; each alert carries its own end, so the page drops it on time.
    async alerts() {
      if (!liveAlerts) return { value: [], at: Date.now() };
      try { return await liveAlerts(); } catch { return { value: [], at: null }; }
    },
    async weather() {
      if (!liveWeather) return { value: mock.weather, stale: false, at: Date.now() };
      try {
        const r = await liveWeather();
        status.weather = r.stale ? 'stale' : 'ok';
        if (!r.stale) logOk('weather');
        return r;
      } catch (err) {
        status.weather = 'down';
        logProblem('weather', err);
        return { value: EMPTY_WEATHER, stale: true, at: null };
      }
    },
    // quiet: a side lookup (the 30-day countdown window) that must not change the calendar's health status or add to the log
    async events(fromKey, toKey, quiet) {
      if (!sources.length) {
        // shortcut: sample events are matched by date prefix; only used without a real calendar
        return { value: foldShared(mock.calendar.events.filter((e) => e.start.slice(0, 10) <= toKey && e.end.slice(0, 10) >= fromKey), cfg.people), stale: false, at: Date.now() };
      }
      const results = await Promise.allSettled(sources.map((s) => s(fromKey, toKey)));
      const ok = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
      results.forEach((r, i) => { if (quiet) return; if (r.status === 'rejected') logProblem('calendar ' + cfg.ical[i].name, r.reason); else if (!r.value.stale) logOk('calendar ' + cfg.ical[i].name); });
      const stale = ok.length < results.length || ok.some((r) => r.stale);
      if (!quiet) status.calendar = ok.length === 0 ? 'down' : stale ? 'stale' : 'ok';
      // an event from a team's schedule feed (cfg.teams: lower-cased calendar name -> { id, priority, sport? }) is that team's game
      const value = foldShared(ok.flatMap((r) => r.events).map((e) => {
        const team = cfg.teams && cfg.teams.get(e.calendarName.toLowerCase());
        return team ? { ...e, team: team.id, teamRank: team.priority, ...(team.sport && { sport: team.sport }) } : e;
      }), cfg.people).sort((a, b) => (a.allDay === b.allDay ? Date.parse(a.start) - Date.parse(b.start) : a.allDay ? -1 : 1));
      // the data is as old as its oldest source (a failed one: when it last served events); none loaded at all means unknown (null)
      const ats = results.map((r, i) => (r.status === 'fulfilled' ? r.value.at : sources[i].lastAt())).filter(Boolean);
      // down: no calendar answered, so an empty day means "not loading", not "free"
      // missing: some calendar gave nothing for this range (no saved copy either), so its events are not in `value`
      return { value, stale, partial: ok.some((r) => r.partial), missing: ok.length < results.length, down: ok.length === 0, at: ats.length ? Math.min(...ats) : null };
    },
  };
}
