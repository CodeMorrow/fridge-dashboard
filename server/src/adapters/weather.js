import { readCapped } from '../http-util.js';
import { fetchNws, overlay } from './nws.js';
import { logProblem } from '../log.js';

// Open-Meteo (no API key). CC BY 4.0: the page shows "Weather data by Open-Meteo.com". nws.js overlays the National Weather Service on top of it.
export function wmoText(code) {
  if (code <= 1) return 'Sunny';
  if (code === 2) return 'Partly cloudy';
  if (code === 3) return 'Cloudy';
  if (code === 45 || code === 48) return 'Fog';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'Snow';
  if (code >= 95) return 'Storms';
  return code >= 80 ? 'Showers' : 'Rain';
}

const rnd = (x) => (x == null ? null : Math.round(x)); // a missing value stays missing; Math.round(null) would be 0 degrees

export const EMPTY_WEATHER = { current: { temp: null, code: 0, text: '', hi: null, lo: null }, daily: [], hourly: [] };

export function weatherUrl({ lat, lon }) {
  return 'https://api.open-meteo.com/v1/forecast?latitude=' + lat.toFixed(2) + '&longitude=' + lon.toFixed(2) + // about 1 km: the forecast is no sharper, and the house's exact spot stays home
    '&current=temperature_2m,weather_code&hourly=temperature_2m,weather_code' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset' +
    '&temperature_unit=fahrenheit&timezone=America%2FChicago&forecast_days=10';
}

// Open-Meteo response -> the API contract (10 daily rows, ~12 hourly rows two hours apart starting this hour).
export function normalize(j) {
  const d = j && j.daily, c = j && j.current, hr = j && j.hourly;
  if (!d || !c || !hr || !Array.isArray(d.time) || !Array.isArray(hr.time) || !d.time.length) throw new Error('unexpected weather response');
  const daily = d.time.map((date, i) => ({
    date,
    code: d.weather_code[i] ?? 0,
    hi: rnd(d.temperature_2m_max[i]),
    lo: rnd(d.temperature_2m_min[i]),
    precipChance: rnd(d.precipitation_probability_max[i]), // null = unknown (not 0%)
    sunrise: d.sunrise[i],
    sunset: d.sunset[i],
  }));
  const thisHour = c.time.slice(0, 13) + ':00';
  const hourly = [];
  let n = 0;
  for (let i = 0; i < hr.time.length && hourly.length < 12; i++) {
    if (hr.time[i] < thisHour) continue;
    if (n++ % 2 === 0) hourly.push({ time: hr.time[i], temp: rnd(hr.temperature_2m[i]), code: hr.weather_code[i] ?? 0 });
  }
  const code = c.weather_code ?? 0;
  return { current: { temp: rnd(c.temperature_2m), code, text: wmoText(code), hi: daily[0].hi, lo: daily[0].lo }, daily, hourly };
}

export async function fetchWeather(cfg) {
  const res = await fetch(weatherUrl(cfg), { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error('weather HTTP ' + res.status);
  const w = normalize(JSON.parse(await readCapped(res, 1_000_000, 'weather response')));
  // NWS (US only) has better sky words and temperatures; if it is down or the place is outside the US, Open-Meteo alone is shown
  try { return overlay(w, await fetchNws(cfg)); } catch (err) { logProblem('weather nws', err); return w; }
}
