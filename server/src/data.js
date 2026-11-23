// Where the page's data comes from: live adapters when configured, the sample data otherwise.
import { cached } from './cache.js';
import { fetchWeather, EMPTY_WEATHER } from './adapters/weather.js';
import { calendarSource } from './adapters/calendar-ics.js';

// The same failure repeats on every poll; log it when it first appears or changes, and again at most hourly. Messages are cut short.
const lastLog = {};
export function logProblem(source, err) {
  const msg = String(err && err.message).replace(/\s+/g, ' ').slice(0, 160);
  const prev = lastLog[source];
  if (prev && prev.msg === msg && Date.now() - prev.at < 3600e3) return;
  lastLog[source] = { msg, at: Date.now() };
  console.error(source + ':', msg);
}
export const resetProblemLog = () => { for (const k in lastLog) delete lastLog[k]; }; // tests only

export function createData(cfg, mock) {
  const status = { weather: cfg.weatherLive ? 'down' : 'mock', calendar: cfg.ical.length ? 'down' : 'mock' };
  const liveWeather = cfg.weatherLive ? cached(30 * 60_000, () => fetchWeather(cfg)) : null;
  const sources = cfg.ical.map(calendarSource);

  return {
    status,
    live: cfg.weatherLive || sources.length > 0,
    async weather() {
      if (!liveWeather) return { value: mock.weather, stale: false, at: Date.now() };
      try {
        const r = await liveWeather();
        status.weather = r.stale ? 'stale' : 'ok';
        return r;
      } catch (err) {
        status.weather = 'down';
        logProblem('weather', err);
        return { value: EMPTY_WEATHER, stale: true, at: null };
      }
    },
    async events(fromKey, toKey) {
      if (!sources.length) {
        // shortcut: sample events are matched by date prefix; only used without a real calendar
        return { value: mock.calendar.events.filter((e) => e.start.slice(0, 10) <= toKey && e.end.slice(0, 10) >= fromKey), stale: false, at: Date.now() };
      }
      const results = await Promise.allSettled(sources.map((s) => s(fromKey, toKey)));
      const ok = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
      results.forEach((r, i) => { if (r.status === 'rejected') logProblem('calendar ' + cfg.ical[i].name, r.reason); });
      const stale = ok.length < results.length || ok.some((r) => r.stale);
      status.calendar = ok.length === 0 ? 'down' : stale ? 'stale' : 'ok';
      // an event from a team's schedule feed (cfg.teams: lower-cased calendar name -> team id) is that team's game
      const value = ok.flatMap((r) => r.events).map((e) => {
        const team = cfg.teams && cfg.teams.get(e.calendarName.toLowerCase());
        return team ? { ...e, team } : e;
      }).sort((a, b) => (a.allDay === b.allDay ? Date.parse(a.start) - Date.parse(b.start) : a.allDay ? -1 : 1));
      // the data is as old as its oldest source; none loaded at all means unknown (null)
      const ats = ok.map((r) => r.at).filter(Boolean);
      return { value, stale, partial: ok.some((r) => r.partial), at: ats.length ? Math.min(...ats) : null };
    },
  };
}
