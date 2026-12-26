// Holiday themes: which one (if any) a date gets, and its colors. The date rules mirror server/src/holidays.js (a test keeps them equal);
// they live here too because the page decides from its own clock, which is what ?now= demos and the frame's wrong-clock minute need.
import { addKey } from './util.js';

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
  return key(y, Math.floor((h + l - 7 * m + 114) / 31), ((h + l - 7 * m + 114) % 31) + 1);
};

// light/dark accent, a pale tint (mixed by theme.js when not given), and for the three long seasons their own neutrals: light ones, and
// dark ones (with the card color, so their tint is given too). Text on the accent is picked by theme.js (white or near-black, whichever reads better).
const N = (bg, alt, ln, mu) => ({ bg, alt, ln, mu });
const D = (bg, sf, alt, ln, mu) => ({ bg, sf, alt, ln, mu });
export const SEASONS = {
  christmas: { light: '#B3202A', dark: '#5FCB8A', soft: { light: '#FBE3E2', dark: '#293629' }, neutrals: N('#F3F0E8', '#E7E1D2', '#D8D2C2', '#5A5547'),
    darkNeutrals: D('#15110F', '#1F1A17', '#29221E', '#3B322C', '#B9ADA2') }, // red by day, evergreen by night
  newyear: { light: '#1C2B5E', dark: '#F2C14E', soft: { light: '#E3E6F4', dark: '#3A3633' }, neutrals: N('#F3F1EA', '#E4E4EC', '#D3D4DE', '#515668'),
    darkNeutrals: D('#0E1220', '#171C2E', '#1F2539', '#2D3449', '#AEB5C8') }, // champagne on midnight navy
  thanksgiving: { light: '#9A430F', dark: '#F29A62', soft: { light: '#F7E3D0', dark: '#422E21' }, neutrals: N('#F5EEE3', '#EADFCF', '#DCD0BD', '#5C5143'),
    darkNeutrals: D('#16120E', '#201A15', '#2A231C', '#3C3329', '#BBAE9F') },
  valentines: { light: '#C2185B', dark: '#FF7DAE', soft: { light: '#FCE4EC' } },
  easter: { light: '#6A45B8', dark: '#B79CFF', soft: { light: '#EDE7F6' } },
  mothers: { light: '#B8325F', dark: '#FF86AA', soft: { light: '#FDE7EF' } },
  memorial: { light: '#1F3A93', dark: '#9DB2FF', soft: { light: '#E3E8F7' } },
  fathers: { light: '#1E5A8A', dark: '#7FBCEB', soft: { light: '#E1EEF7' } },
  july4: { light: '#B3261E', dark: '#FF8A80', soft: { light: '#FBE3E1' } },
  labor: { light: '#2F5D8A', dark: '#86B7E8', soft: { light: '#E2ECF5' } },
  halloween: { light: '#A64403', dark: '#FF9A4D', soft: { light: '#FDEBD8' } },
};
Object.keys(SEASONS).forEach((id) => { SEASONS[id].id = id; });

// The id of the theme for a date key (YYYY-MM-DD), or null. Christmas Dec 1-25, New Year Dec 26-Jan 1, Thanksgiving week Monday to Saturday,
// every other holiday on its own day.
export function seasonIdFor(k) {
  const y = +k.slice(0, 4), m = +k.slice(5, 7), d = +k.slice(8, 10);
  if (m === 12) return d <= 25 ? 'christmas' : 'newyear';
  if (m === 1 && d === 1) return 'newyear';
  const tg = nth(y, 11, 4, 4);
  if (k >= addKey(tg, -3) && k <= addKey(tg, 2)) return 'thanksgiving';
  const single = [['valentines', key(y, 2, 14)], ['easter', easter(y)], ['mothers', nth(y, 5, 0, 2)], ['memorial', nth(y, 5, 1, -1)], ['fathers', nth(y, 6, 0, 3)],
    ['july4', key(y, 7, 4)], ['labor', nth(y, 9, 1, 1)], ['halloween', key(y, 10, 31)]];
  for (let i = 0; i < single.length; i++) if (single[i][1] === k) return single[i][0];
  return null;
}
export const seasonFor = (k) => SEASONS[seasonIdFor(k)] || null;
// Spoken names for the month view's mark; the test keeps them equal to the server's holiday labels
export const HOLIDAY_NAMES = { newyear: "New Year's Day", valentines: "Valentine's Day", easter: 'Easter', mothers: "Mother's Day", memorial: 'Memorial Day', fathers: "Father's Day",
  july4: 'Fourth of July', labor: 'Labor Day', halloween: 'Halloween', thanksgiving: 'Thanksgiving', christmas: 'Christmas' };
// The id of the holiday that falls on this very day (the month view's mark), or null: a long season counts only its holiday itself.
export function holidayIdFor(k) {
  const id = seasonIdFor(k), y = +k.slice(0, 4);
  const day = { christmas: key(y, 12, 25), newyear: key(y, 1, 1), thanksgiving: nth(y, 11, 4, 4) }[id];
  return id && (!day || day === k) ? id : null;
}
