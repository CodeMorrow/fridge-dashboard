import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Tiny .env reader; real env vars win.
const envFile = fileURLToPath(new URL('../.env', import.meta.url));
// Tests must never read the developer's private .env (they would go live and depend on it).
try {
  if (process.env.NODE_ENV !== 'test') for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2'); // KEY="value" -> value
  }
} catch { /* no .env yet, fine */ }

// ICAL_URLS="Family=https://...,Mary=https://..." (name before the first "="). webcal:// is read as https://.
// The name can't contain : / ? # so a URL's own "=" (for example ?cid=1) is never mistaken for the separator.
// Errors never include any part of the value: it is a credential.
export function parseIcalUrls(s) {
  const unquote = (x) => x.trim().replace(/^(["'])(.*)\1$/, '$2').trim();
  return (s || '').split(',').map(unquote).filter(Boolean).map((entry, i) => {
    const m = entry.match(/^([^=:/?#]+)=(.+)$/);
    const name = m ? m[1].trim() : 'Calendar';
    const url = unquote(m ? m[2] : entry).replace(/^webcal:\/\//i, 'https://');
    let ok = false;
    try { ok = new URL(url).protocol === 'https:'; } catch { /* not a URL */ }
    if (!ok) throw new Error(`ICAL_URLS entry ${i + 1} is not a valid https URL`);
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
  writeLimit: num('WRITE_LIMIT', 60, 1, 100000), // list changes per minute per client (the frame is one client); a change costs Todoist about 5 requests with the reads around it
  // Host names the server answers to (IP addresses and localhost are always fine). Blocks DNS-rebinding from a web page.
  allowedHosts: (process.env.ALLOWED_HOSTS || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
};
