// Time zone math without a library. The family's zone is America/Chicago; other zones appear only through calendar data.
const fmts = Object.create(null); // no prototype: a TZID like "constructor" must not find an inherited key
const fmt = (zone) => fmts[zone] || (fmts[zone] = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: false }));
const parts = (ms, zone) => { const o = {}; fmt(zone || 'America/Chicago').formatToParts(ms).forEach((x) => { o[x.type] = x.value; }); return o; };
export const pad = (n) => String(n).padStart(2, '0');

export const keyOf = (ms) => { const o = parts(ms); return `${o.year}-${pad(o.month)}-${pad(o.day)}`; };
export const hourMinOf = (ms) => { const o = parts(ms); return [+o.hour % 24, +o.minute]; }; // Chicago wall clock
export const addKey = (key, n) => { const [y, m, d] = key.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };

// Instant of local midnight for a 'YYYY-MM-DD' Chicago date. 06:00 UTC is 00:00 in winter and 01:00 in summer.
export function dayStart(key) {
  const [y, m, d] = key.split('-').map(Number);
  const t = Date.UTC(y, m - 1, d, 6);
  return +parts(t).hour % 24 === 1 ? t - 3600e3 : t;
}

// Calendar feeds sometimes use Windows zone names instead of IANA ones.
const WINDOWS = Object.assign(Object.create(null), {
  'Eastern Standard Time': 'America/New_York', 'Central Standard Time': 'America/Chicago', 'Mountain Standard Time': 'America/Denver',
  'US Mountain Standard Time': 'America/Phoenix', 'Pacific Standard Time': 'America/Los_Angeles', 'Alaskan Standard Time': 'America/Anchorage',
  'Hawaiian Standard Time': 'Pacific/Honolulu', 'UTC': 'UTC',
});
const validZone = (z) => { try { fmt(z); return true; } catch { return false; } };
// Which IANA zone to read a wall-clock time in: the TZID if it is a known IANA or Windows name, otherwise Chicago.
export function zoneFor(tzid) {
  const name = WINDOWS[tzid] || tzid;
  return name && validZone(name) ? name : 'America/Chicago';
}
export const knownZone = (tzid) => !!tzid && (!!WINDOWS[tzid] || validZone(tzid));

// The instant at which the wall clock in `zone` reads y-m-d h:mi:s. The offsets a day either side bracket any DST change (zones change
// at most once a day). A repeated (fall-back) time is the first one; a skipped (spring-forward) time uses the offset from before the
// change, so 2:30 AM on that day is 3:30 AM daylight time, as RFC 5545 and Google say.
export function wallToUtc(y, m, d, h, mi, s, zone) {
  const guess = Date.UTC(y, m - 1, d, h, mi, s || 0);
  const off = (t) => { const o = parts(t, zone); return Date.UTC(+o.year, +o.month - 1, +o.day, +o.hour % 24, +o.minute, +o.second) - t; };
  const before = off(guess - 864e5), after = off(guess + 864e5);
  const fits = [guess - before, guess - after].filter((t) => guess - off(t) === t); // instants whose wall clock reads the time asked for
  return fits.length ? Math.min(...fits) : guess - before;
}
