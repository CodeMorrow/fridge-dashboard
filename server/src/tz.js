// America/Chicago day math without a library.
const dtf = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hour12: false });
const parts = (ms) => { const o = {}; dtf.formatToParts(ms).forEach((x) => { o[x.type] = x.value; }); return o; };
const pad = (n) => String(n).padStart(2, '0');

export const keyOf = (ms) => { const o = parts(ms); return `${o.year}-${pad(o.month)}-${pad(o.day)}`; };
export const addKey = (key, n) => { const [y, m, d] = key.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };

// Instant of local midnight for a 'YYYY-MM-DD' Chicago date. 06:00 UTC is 00:00 in winter and 01:00 in summer.
export function dayStart(key) {
  const [y, m, d] = key.split('-').map(Number);
  const t = Date.UTC(y, m - 1, d, 6);
  return +parts(t).hour % 24 === 1 ? t - 3600e3 : t;
}
