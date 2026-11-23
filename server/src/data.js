// Where the page's data comes from: live adapters when configured, the sample data otherwise.
import { cached } from './cache.js';
import { fetchWeather, EMPTY_WEATHER } from './adapters/weather.js';
import { calendarSource } from './adapters/calendar-ics.js';
import { logProblem } from './log.js';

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
    // quiet: a side lookup (the 30-day countdown window) that must not change the calendar's health status or add to the log
    async events(fromKey, toKey, quiet) {
      if (!sources.length) {
        // shortcut: sample events are matched by date prefix; only used without a real calendar
        return { value: mock.calendar.events.filter((e) => e.start.slice(0, 10) <= toKey && e.end.slice(0, 10) >= fromKey), stale: false, at: Date.now() };
      }
      const results = await Promise.allSettled(sources.map((s) => s(fromKey, toKey)));
      const ok = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
      results.forEach((r, i) => { if (r.status === 'rejected' && !quiet) logProblem('calendar ' + cfg.ical[i].name, r.reason); });
      const stale = ok.length < results.length || ok.some((r) => r.stale);
      if (!quiet) status.calendar = ok.length === 0 ? 'down' : stale ? 'stale' : 'ok';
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
