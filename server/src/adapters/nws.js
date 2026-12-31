import { getText } from '../http-util.js';

// National Weather Service (api.weather.gov, US only, no key). It gives words ("Mostly Sunny"), not codes, in 12-hour day and night
// periods for 7 days plus an hourly forecast. We turn the words into the same icon names the page draws (web/src/icons.js).
// NWS asks for a contact in the User-Agent and may block generic ones; NWS_CONTACT (optional, .env) adds one. Unset: nothing identifying is sent.
const headers = (contact) => ({ 'User-Agent': contact ? `fridge-dashboard (${contact})` : 'fridge-dashboard', Accept: 'application/geo+json' });
// the night twin of each icon name; keep in step with NIGHT in web/src/icons.js
export const NIGHT = { sun: 'moon', mostlysunny: 'mostlyclear', part: 'nightpart', mostlycloudy: 'nightmostlycloudy', fog: 'nightfog', lightrain: 'nightlightrain', rain: 'nightrain', heavyrain: 'nightheavyrain',
  freezing: 'nightfreezing', shower: 'nightshower', storm: 'nightstorm', hail: 'nighthail', snow: 'nightsnow', heavysnow: 'nightheavysnow', snowshower: 'nightsnowshower' };
const POP_MIN = 20; // below this chance of precipitation the sky icon wins over a rain or snow icon

const SKY = { fog: 'fog', haze: 'fog', smoke: 'fog', 'mostly sunny': 'mostlysunny', 'mostly clear': 'mostlysunny', 'partly sunny': 'part', 'partly cloudy': 'part', 'increasing clouds': 'part', 'decreasing clouds': 'part', 'mostly cloudy': 'mostlycloudy', cloudy: 'cloud', sunny: 'sun', clear: 'sun', frost: 'sun' }; // frost forms on clear nights
const SKY_RE = /fog|haze|smoke|mostly sunny|mostly clear|partly sunny|partly cloudy|increasing clouds|decreasing clouds|mostly cloudy|cloudy|sunny|clear|frost/;

// shortForecast words + chance of precipitation (0-100) -> icon name; day false gives the night version
export function nwsIcon(text, pop, day) {
  const t = String(text).toLowerCase();
  let n = null;
  if (pop >= POP_MIN) {
    if (/thunder/.test(t)) n = 'storm';
    else if (/freezing|sleet|wintry|rain and snow|\bice\b/.test(t)) n = 'freezing';
    else if (/snow showers|flurries/.test(t)) n = 'snowshower';
    else if (/heavy snow|blizzard/.test(t)) n = 'heavysnow';
    else if (/snow/.test(t)) n = 'snow';
    else if (/heavy rain/.test(t)) n = 'heavyrain';
    else if (/showers/.test(t)) n = 'shower';
    else if (/drizzle/.test(t)) n = 'lightrain';
    else if (/rain/.test(t)) n = 'rain';
  }
  if (!n) {
    // a "chance of ..." clause is not the sky; read the sky word from what is left, else from the whole text
    const rest = t.replace(/\b(slight )?chance [a-z ]+?( then|$)/g, ' ').replace(/\bthen\b/g, ' ');
    const m = rest.match(SKY_RE) || t.match(SKY_RE);
    n = m ? SKY[m[0]] : 'cloud';
  }
  return day ? n : (NIGHT[n] || n);
}

let grid = null; // the forecast URLs for this place; they do not change, so look them up once
async function getJson(url, what, contact) {
  return JSON.parse(await getText(url, what, 3_000_000, headers(contact)));
}

// -> { daily: { 'YYYY-MM-DD': { hi, lo, pop, icon, nIcon } }, hourly: { 'YYYY-MM-DDTHH:00': { temp, icon } } }; the page words each icon itself (icons.js)
export function parseNws(forecast, hourly) {
  const fp = forecast && forecast.properties && forecast.properties.periods, hp = hourly && hourly.properties && hourly.properties.periods;
  if (!Array.isArray(fp) || !Array.isArray(hp)) throw new Error('unexpected NWS response');
  const pop = (p) => (p.probabilityOfPrecipitation && p.probabilityOfPrecipitation.value) || 0;
  const daily = {};
  for (const p of fp) {
    const date = String(p.startTime).slice(0, 10), d = daily[date] || (daily[date] = {});
    if (p.isDaytime) Object.assign(d, { hi: p.temperature, icon: nwsIcon(p.shortForecast, pop(p), true) });
    else Object.assign(d, { lo: p.temperature, // the night that starts on this date, as Weather Underground shows it
       nIcon: nwsIcon(p.shortForecast, pop(p), false) }); // a later night period for the same date wins over the early-morning one
    d.pop = Math.max(d.pop || 0, pop(p)); // the date's rain chance is the higher of its day and night
  }
  const hours = {};
  for (const p of hp) hours[String(p.startTime).slice(0, 13) + ':00'] = { temp: p.temperature, icon: nwsIcon(p.shortForecast, pop(p), p.isDaytime) };
  return { daily, hourly: hours };
}

export async function fetchNws({ lat, lon, nwsContact }) {
  if (!grid) {
    const pt = await getJson('https://api.weather.gov/points/' + lat.toFixed(2) + ',' + lon.toFixed(2), 'NWS points', nwsContact);
    const { forecast, forecastHourly } = pt.properties || {};
    // the URLs come from the response; only ever follow them to NWS itself
    if (![forecast, forecastHourly].every((u) => typeof u === 'string' && u.startsWith('https://api.weather.gov/'))) throw new Error('unexpected NWS points response');
    grid = { forecast, forecastHourly };
  }
  try {
    const [f, h] = await Promise.all([getJson(grid.forecast, 'NWS forecast', nwsContact), getJson(grid.forecastHourly, 'NWS hourly', nwsContact)]);
    return parseNws(f, h);
  } catch (err) { grid = null; throw err; } // NWS can remap its grid; look it up again next time
}
export const resetNws = () => { grid = null; }; // tests only

// Warnings, watches and advisories in force at this point (statements and the rest are left out), the most pressing first.
const rank = (a) => (a.event === 'Tornado Warning' ? 0 : ({ Extreme: 1, Severe: 2, Moderate: 3 })[a.severity] || 4);
export function parseAlerts(json) {
  if (!json || !Array.isArray(json.features)) throw new Error('unexpected NWS alerts response');
  return json.features.map((f) => (f && f.properties) || {})
    .filter((p) => p.status === 'Actual' && p.messageType !== 'Cancel' && /(Warning|Watch|Advisory)$/.test(p.event))
    .sort((a, b) => rank(a) - rank(b) || Date.parse(a.onset) - Date.parse(b.onset))
    .map((p) => ({ event: p.event, onset: p.onset || null, ends: p.ends || p.expires || null })); // `ends` is the weather's end; `expires` is only the message's
}
export async function fetchAlerts({ lat, lon, nwsContact }) {
  return parseAlerts(await getJson('https://api.weather.gov/alerts/active?point=' + lat.toFixed(2) + ',' + lon.toFixed(2), 'NWS alerts', nwsContact));
}

// Lay NWS's words over an Open-Meteo weather object. Only fields NWS actually has are replaced, so a date NWS lacks (days 8-10, or the
// morning half of today) keeps Open-Meteo's values and the page falls back to the weather code for its icon.
export function overlay(w, nws) {
  const daily = w.daily.map((d) => {
    const n = nws.daily[d.date];
    if (!n) return d;
    const o = { ...d };
    if (n.hi != null) Object.assign(o, { hi: n.hi, precipChance: n.pop, icon: n.icon });
    if (n.lo != null) Object.assign(o, { lo: n.lo, nIcon: n.nIcon });
    return o;
  });
  const hourly = w.hourly.map((x) => { const n = nws.hourly[x.time]; return n ? { ...x, temp: n.temp ?? x.temp, icon: n.icon } : x; }); // NWS null or missing temp keeps Open-Meteo's
  const n0 = hourly.length && nws.hourly[hourly[0].time]; // this hour
  const current = { ...w.current, ...(n0 ? { icon: n0.icon } : {}) };
  return { current, daily, hourly };
}
