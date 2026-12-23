// Major US holidays that get a countdown chip. Edit HOLIDAYS to add or drop one.
import { keyOf, addKey } from './tz.js';
const key = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
// nth weekday (0 = Sunday) of a month; n = -1 is the last one
const nth = (y, m, wd, n) => {
  if (n > 0) return key(y, m, 1 + ((wd - new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 7) % 7) + 7 * (n - 1));
  const last = new Date(Date.UTC(y, m, 0));
  return key(y, m, last.getUTCDate() - ((last.getUTCDay() - wd + 7) % 7));
};
// Easter Sunday (anonymous Gregorian computus)
const easter = (y) => {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1;
  return key(y, mo, da);
};
export const HOLIDAYS = [
  ["New Year's Day", (y) => key(y, 1, 1)],
  ["Valentine's Day", (y) => key(y, 2, 14)],
  ['Easter', easter],
  ["Mother's Day", (y) => nth(y, 5, 0, 2)],
  ['Memorial Day', (y) => nth(y, 5, 1, -1)],
  ["Father's Day", (y) => nth(y, 6, 0, 3)],
  ['Fourth of July', (y) => key(y, 7, 4)],
  ['Labor Day', (y) => nth(y, 9, 1, 1)],
  ['Halloween', (y) => key(y, 10, 31)],
  ['Thanksgiving', (y) => nth(y, 11, 4, 4)],
  ['Christmas', (y) => key(y, 12, 25)],
];

// Holidays from `today` (YYYY-MM-DD) through `days` days ahead, nearest first, as { label, date }.
export function upcomingHolidays(today, days = 30) {
  const y = +today.slice(0, 4), end = addKey(today, days);
  return [y, y + 1].flatMap((yy) => HOLIDAYS.map(([label, f]) => ({ label, date: f(yy) })))
    .filter((h) => h.date >= today && h.date <= end).sort((a, b) => (a.date < b.date ? -1 : 1));
}

// A calendar entry gets a countdown when its notes (description) contain #countdown. Only the soonest of a repeating series counts
// (same title), and only entries starting from today through `days` days ahead. Returns { label, date } like the holidays.
export function calendarCountdowns(events, today, days = 30) {
  const end = addKey(today, days), seen = Object.create(null); // no prototype: a title like "constructor" is just a title
  (events || []).filter((e) => e && typeof e.notes === 'string' && /#countdown\b/i.test(e.notes)).forEach((e) => {
    const date = e.allDay ? e.start : keyOf(Date.parse(e.start));
    const label = String(e.title).slice(0, 40);
    if (date >= today && date <= end && (!(label in seen) || date < seen[label].date)) seen[label] = { label, date };
  });
  return Object.keys(seen).map((k) => seen[k]);
}

// Holidays plus tagged calendar entries, nearest first. On the same day the family's own entry leads: the header shows only one.
export const countdownsFor = (today, events, days = 30) =>
  calendarCountdowns(events, today, days).concat(upcomingHolidays(today, days)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
