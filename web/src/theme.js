import { S, weatherOf } from './store.js';
import { keyOf, minutesOf } from './util.js';

const sunMin = (s) => +s.slice(11, 13) * 60 + +s.slice(14, 16); // 'YYYY-MM-DDTHH:MM' (no zone, already Omaha time)
const hm = (s) => +s.slice(0, 2) * 60 + +s.slice(3, 5);

// Dark between sunset and sunrise; fixed hours from the profile when sun times are missing.
export function wantDark(d) {
  const th = S.profile.theme || {};
  const m = minutesOf(d);
  const today = keyOf(d);
  const dd = S.st && weatherOf(S.st).daily.filter((x) => x.date === today)[0];
  if (th.source === 'sun' && dd && dd.sunrise && dd.sunset) return m < sunMin(dd.sunrise) || m >= sunMin(dd.sunset);
  const f = th.fallback || { darkStart: '21:00', darkEnd: '06:00' };
  const a = hm(f.darkStart), b = hm(f.darkEnd);
  return a > b ? m >= a || m < b : m >= a && m < b;
}

const rgb = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
const hex = (a) => '#' + a.map((v) => ('0' + Math.round(v).toString(16)).slice(-2)).join('');
const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => y[i] + (v - y[i]) * t)); };
const lum = (x) => { const c = rgb(x).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const contrast = (a, b) => { const p = lum(a), q = lum(b); return (Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05); };

const game = () => (S.game && S.profile.gameDay && S.profile.gameDay[S.game]) || null;
export const gameLabel = () => (game() ? game().label : '');

// One accent per theme; a game-day override swaps it (per theme). Neutrals come from CSS (.t-light / .t-dark).
export function applyTheme(stage, dark) {
  const g = game();
  const ac = (g || S.profile.accent)[dark ? 'dark' : 'light'];
  stage.className = dark ? 't-dark' : 't-light';
  stage.style.setProperty('--ac', ac);
  stage.style.setProperty('--soft', dark ? mix(ac, '#18222A', 0.16) : mix(ac, '#FFFFFF', 0.14));
  stage.style.setProperty('--on', contrast(ac, '#FFFFFF') >= contrast(ac, '#0B1220') ? '#FFFFFF' : '#0B1220');
}
