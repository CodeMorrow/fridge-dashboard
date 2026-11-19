// Where the page's data comes from: live adapters when configured, the sample data otherwise.
import { cached } from './cache.js';
import { fetchWeather, EMPTY_WEATHER } from './adapters/weather.js';
import { calendarSource } from './adapters/calendar-ics.js';

export function createData(cfg, mock) {
  const status = { weather: cfg.weatherLive ? 'down' : 'mock', calendar: cfg.ical.length ? 'down' : 'mock' };
  const liveWeather = cfg.weatherLive ? cached(30 * 60_000, () => fetchWeather(cfg)) : null;
  const sources = cfg.ical.map(calendarSource);

  return {
    status,
    live: cfg.weatherLive || sources.length > 0,
    async weather() {
      if (!liveWeather) return { value: mock.weather, stale: false };
      try {
        const r = await liveWeather();
        status.weather = r.stale ? 'stale' : 'ok';
        return r;
      } catch (err) {
        status.weather = 'down';
        console.error('weather:', err.message);
        return { value: EMPTY_WEATHER, stale: true };
      }
    },
    async events(fromKey, toKey) {
      if (!sources.length) {
        // shortcut: sample events are matched by date prefix; only used without a real calendar
        return { value: mock.calendar.events.filter((e) => e.start.slice(0, 10) <= toKey && e.end.slice(0, 10) >= fromKey), stale: false };
      }
      const results = await Promise.allSettled(sources.map((s) => s(fromKey, toKey)));
      const ok = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
      results.filter((r) => r.status === 'rejected').forEach((r) => console.error('calendar:', r.reason.message));
      const stale = ok.length < results.length || ok.some((r) => r.stale);
      status.calendar = ok.length === 0 ? 'down' : stale ? 'stale' : 'ok';
      const value = ok.flatMap((r) => r.events).sort((a, b) => (a.allDay === b.allDay ? Date.parse(a.start) - Date.parse(b.start) : a.allDay ? -1 : 1));
      return { value, stale };
    },
  };
}
