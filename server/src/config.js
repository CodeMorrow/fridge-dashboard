import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Tiny .env reader; real env vars win. A value in quotes may run over several lines (ICAL_URLS, one calendar per line).
export function parseEnv(text) {
  const found = text.matchAll(/^[^\S\n]*([A-Z0-9_]+)[^\S\n]*=[^\S\n]*("[^"]*"|'[^']*'|.*?)[^\S\n]*$/gm);
  return Array.from(found, (m) => [m[1], m[2].replace(/^(["'])([\s\S]*)\1$/, '$2')]); // KEY="value" -> value
}
const envFile = fileURLToPath(new URL('../.env', import.meta.url));
// Tests must never read the developer's private .env (they would go live and depend on it).
try {
  if (process.env.NODE_ENV !== 'test') for (const [key, value] of parseEnv(readFileSync(envFile, 'utf8'))) if (!(key in process.env)) process.env[key] = value;
} catch { /* no .env yet, fine */ }

// ICAL_URLS="Family=https://...,Partner=https://..." (commas or new lines between entries, # starts a commented-out line; name before the first "="). webcal:// is read as https://.
// The name can't contain : / ? # so a URL's own "=" (for example ?cid=1) is never mistaken for the separator.
// Errors never include any part of the value: it is a credential.
// Names key everything (teams, people, which Google calendar an edit goes to), so they must differ, case ignored: unnamed entries
// are "Calendar", "Calendar 2", ... and a repeated name stops the server.
export function parseIcalUrls(s) {
  const unquote = (x) => x.trim().replace(/^(["'])(.*)\1$/, '$2').trim();
  const seen = new Set();
  let unnamed = 0;
  return (s || '').replace(/^\s*#.*$/gm, '').split(/[,\n]/).map(unquote).filter(Boolean).map((entry, i) => {
    const m = entry.match(/^([^=:/?#]+)=(.+)$/);
    const name = m ? unquote(m[1]) : 'Calendar' + (++unnamed > 1 ? ' ' + unnamed : '');
    if (seen.has(name.toLowerCase())) throw new Error(`ICAL_URLS entry ${i + 1} repeats the name "${name}"; give each calendar its own Name=`);
    seen.add(name.toLowerCase());
    const url = unquote(m ? m[2] : entry).replace(/^webcal:\/\//i, 'https://');
    let ok = false;
    try { ok = new URL(url).protocol === 'https:'; } catch { /* not a URL */ }
    if (!ok) throw new Error(`ICAL_URLS entry ${i + 1} is not a valid https URL`);
    return { name, url };
  });
}

// A display profile's "teams": [{ id, calendar, priority, sport? }]. `calendar` is an ICAL_URLS name (case-insensitive); every event in that
// feed is one of that team's games. `id` is a gameDay key (its colors; two feeds may share one, e.g. a school's football and
// basketball); a lower priority number wins a day with two games.
// Errors name the field, never its value (a URL pasted into the wrong place stays out of logs). Returns the list sorted by priority.
export function parseTeams(profile, where) {
  const list = profile.teams ?? [];
  const bad = (what) => { throw new Error(`displays.json "${where}": teams${what}`); };
  if (!Array.isArray(list)) bad(' must be a list');
  const seen = { calendar: new Set(), priority: new Set() };
  list.forEach((t, i) => {
    if (!t || typeof t !== 'object' || Array.isArray(t) || Object.keys(t).some((k) => !['id', 'calendar', 'priority', 'sport'].includes(k))) bad(`[${i}] must be { "id", "calendar", "priority" }, optionally "sport", and nothing else`);
    if (t.sport !== undefined && (typeof t.sport !== 'string' || !t.sport || t.sport.length > 8)) bad(`[${i}].sport must be one emoji`);
    if (typeof t.id !== 'string' || !profile.gameDay || !Object.hasOwn(profile.gameDay, t.id)) bad(`[${i}].id must be one of the gameDay keys`);
    if (typeof t.calendar !== 'string' || !/^[^=:/?#]+$/.test(t.calendar.trim())) bad(`[${i}].calendar must be an ICAL_URLS name (the part before "="), not a URL`);
    if (!Number.isFinite(t.priority)) bad(`[${i}].priority must be a number`);
    for (const [k, v] of [['calendar', t.calendar.trim().toLowerCase()], ['priority', t.priority]]) {
      if (seen[k].has(v)) bad(`[${i}].${k} repeats an earlier team's`);
      seen[k].add(v);
    }
  });
  return list.map((t) => ({ id: t.id, calendar: t.calendar.trim(), priority: t.priority, ...(t.sport && { sport: t.sport }) })).sort((a, b) => a.priority - b.priority);
}

// The frame's theme reads these colors with no fallback (applyTheme): a missing or non-#rrggbb one would throw on every boot.
const HEX = /^#[0-9a-f]{6}$/i;
export function checkColors(profile, where) {
  const ok = (v) => typeof v === 'string' && HEX.test(v);
  const pair = (c, what) => { if (!c || !ok(c.light) || !ok(c.dark)) throw new Error(`displays.json "${where}": ${what} needs "light" and "dark" as #rrggbb colors`); };
  pair(profile.accent, 'accent');
  for (const id in profile.gameDay || {}) pair(profile.gameDay[id], `gameDay.${id}`);
}

// Lower-cased calendar name -> team id, from every display profile (the calendar feeds are shared by all displays). Also checks each profile's colors.
export function teamFeeds(displays) {
  const m = new Map();
  for (const [where, p] of Object.entries(displays)) for (const t of (checkColors(p, where), parseTeams(p, where))) {
    const k = t.calendar.toLowerCase();
    if (m.has(k) && m.get(k).id !== t.id) throw new Error(`displays.json "${where}": teams links one calendar to two different teams across displays`);
    m.set(k, { id: t.id, priority: t.priority, ...(t.sport && { sport: t.sport }) });
  }
  return m;
}

// Todoist is all-or-nothing: token plus both project IDs, or none (sample lists).
export function parseTodoist(env) {
  const token = env.TODOIST_TOKEN, g = env.TODOIST_GROCERIES_ID, t = env.TODOIST_TODOS_ID;
  if (!token && !g && !t) return null;
  if (!token || !g || !t) throw new Error('Todoist needs TODOIST_TOKEN, TODOIST_GROCERIES_ID and TODOIST_TODOS_ID together');
  if (!/^[\w-]+$/.test(g) || !/^[\w-]+$/.test(t)) throw new Error('TODOIST_*_ID values look wrong (expected the project ID from its URL)');
  return { token, lists: { groceries: g, todos: t } };
}

// Calendar edits (Google Calendar API): all three, or none (no edits on live calendars). A credential: never log it.
export function parseGoogle(env) {
  const clientId = env.GOOGLE_CLIENT_ID, clientSecret = env.GOOGLE_CLIENT_SECRET, refreshToken = env.GOOGLE_REFRESH_TOKEN;
  if (!clientId && !clientSecret && !refreshToken) return null;
  if (!clientId || !clientSecret || !refreshToken) throw new Error('Calendar edits need GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN together');
  return { clientId, clientSecret, refreshToken };
}

// The Google calendar ID is in its secret iCal address: /calendar/ical/<id>/private-<key>/basic.ics. Other feeds have none (not editable).
export function googleCalendarId(url) {
  const m = new URL(url).pathname.match(/^\/calendar\/ical\/([^/]+)\/private-[^/]+\/basic\.ics$/);
  try { return m && new URL(url).hostname === 'calendar.google.com' ? decodeURIComponent(m[1]) : null; } catch { return null; } // a stray % must not stop the server
}

// NWS_CONTACT goes into a request header: printable ASCII only (no line breaks), short.
export const contact = (raw) => {
  const v = raw?.trim();
  if (v && !/^[\x20-\x7e]{1,100}$/.test(v)) throw new Error('Bad NWS_CONTACT: use up to 100 plain characters, e.g. an email address');
  return v || null;
};

export const num = (key, dflt, lo, hi) => {
  const raw = process.env[key]?.trim(); // LAT= (empty) means unset, not 0
  const v = Number(raw ? raw : dflt);
  if (!Number.isFinite(v) || v < lo || v > hi) throw new Error(`Bad ${key}: ${process.env[key]}`);
  return v;
};

// Live weather needs LAT/LON from .env; sample weather ignores them.
const coord = (key, max) => {
  if (process.env.WEATHER === 'live' && !process.env[key]?.trim()) throw new Error(`${key} is required with WEATHER=live (see server/.env.example)`);
  return num(key, 0, -max, max);
};
// PLACE: shown on the forecast screen as text; plain characters, short.
export const placeName = (raw) => {
  const v = raw?.trim();
  if (v && !/^[^\p{C}\p{Zl}\p{Zp}]{1,60}$/u.test(v)) throw new Error('Bad PLACE: use up to 60 plain characters, e.g. "Your Town, ST"');
  return v || undefined;
};

export const config = {
  port: num('PORT', 8080, 1, 65535),
  host: process.env.HOST?.trim() || '127.0.0.1', // an empty HOST= would listen on every interface
  weatherLive: process.env.WEATHER === 'live',
  lat: coord('LAT', 90), // no default: where the family lives stays in .env, out of the public repo
  lon: coord('LON', 180),
  place: placeName(process.env.PLACE),
  nwsContact: contact(process.env.NWS_CONTACT),
  ical: parseIcalUrls(process.env.ICAL_URLS),
  todoist: parseTodoist(process.env),
  google: parseGoogle(process.env),
  writeLimit: num('WRITE_LIMIT', 60, 1, 100000), // list changes per minute per client (the frame is one client); a change costs Todoist about 5 requests with the reads around it
  // Host names the server answers to (IP addresses and localhost are always fine). Blocks DNS-rebinding from a web page.
  allowedHosts: (process.env.ALLOWED_HOSTS || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean),
};
