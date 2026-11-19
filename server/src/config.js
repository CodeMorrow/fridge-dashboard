import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Tiny .env reader; real env vars win.
const envFile = fileURLToPath(new URL('../.env', import.meta.url));
// Tests must never read the developer's private .env (they would go live and depend on it).
try {
  if (process.env.NODE_ENV !== 'test') for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
} catch { /* no .env yet, fine */ }

// ICAL_URLS="Family=https://...,Mary=https://..." (name before the first "="). webcal:// is read as https://.
export function parseIcalUrls(s) {
  return (s || '').split(',').map((x) => x.trim()).filter(Boolean).map((entry) => {
    const i = entry.indexOf('=');
    const name = i > 0 ? entry.slice(0, i).trim() : 'Calendar';
    const url = (i > 0 ? entry.slice(i + 1) : entry).trim().replace(/^webcal:\/\//i, 'https://');
    if (!/^https:\/\//.test(url)) throw new Error(`ICAL_URLS: "${name}" is not an https URL`);
    return { name, url };
  });
}

// Todoist is all-or-nothing: token plus both project IDs, or none (sample lists).
export function parseTodoist(env) {
  const token = env.TODOIST_TOKEN, g = env.TODOIST_GROCERIES_ID, t = env.TODOIST_TODOS_ID;
  if (!token && !g && !t) return null;
  if (!token || !g || !t) throw new Error('Todoist needs TODOIST_TOKEN, TODOIST_GROCERIES_ID and TODOIST_TODOS_ID together');
  if (!/^[\w-]+$/.test(g) || !/^[\w-]+$/.test(t)) throw new Error('TODOIST_*_ID values look wrong (expected the project ID from its URL)');
  return { token, lists: { groceries: g, todos: t } };
}

const num = (key, dflt, lo, hi) => {
  const v = Number(process.env[key] ?? dflt);
  if (!Number.isFinite(v) || v < lo || v > hi) throw new Error(`Bad ${key}: ${process.env[key]}`);
  return v;
};

export const config = {
  port: num('PORT', 8080, 1, 65535),
  host: process.env.HOST ?? '127.0.0.1',
  weatherLive: process.env.WEATHER === 'live',
  lat: num('LAT', 41.2565, -90, 90), // Omaha city center
  lon: num('LON', -95.9345, -180, 180),
  ical: parseIcalUrls(process.env.ICAL_URLS),
  todoist: parseTodoist(process.env),
};
