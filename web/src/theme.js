import { S, weatherOf } from './store.js';
import { keyOf, minutesOf, gamesByDay, h } from './util.js';

const sunMin = (s) => +s.slice(11, 13) * 60 + +s.slice(14, 16); // 'YYYY-MM-DDTHH:MM' (no zone, already local time)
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

export const game = () => (S.game && S.profile.gameDay && S.profile.gameDay[S.game]) || null;

// Game days of the profile's teams in these events (and its hand-typed gameSchedule): date key -> team ids, priority first.
// Only teams that also have colors in gameDay count: a half-configured team must not break the week and month views.
const teams = () => (S.profile.teams || []).filter((t) => S.profile.gameDay && S.profile.gameDay[t.id]);
export const games = (events) => gamesByDay(events, teams(), S.profile.gameSchedule);
export const isGame = (e) => !!e.team && teams().some((t) => t.id === e.team); // shown as its day's tag, not as a line
export const gameTag =(id) => S.profile.gameDay[id].tag || S.profile.gameDay[id].label; // "Husker game"
export const sportTag = (sp, k, id) => (sp[k + '|' + id] ? sp[k + '|' + id] + ' ' : '') + gameTag(id); // "🏈 Husker game", on the week and month
// A month cell is narrow: there the emoji takes the word "game"'s place ("🏈 Husker").
export const monthTag = (sp, k, id) => (sp[k + '|' + id] ? sportTag(sp, k, id).replace(/ game$/i, '') : gameTag(id));
// Does this day's cell or card get its teams' colors? Not today on a holiday: the holiday's colors win and only the logo sticker stays.
export const teamTint = (g, isToday) => g.length > 0 && !(S.season && isToday);
// A team's logo (server/team-logos/<id>.png); it removes itself when the owner has not added one.
export const gameLogo = (id, cls) => h('img', { class: 'glogo ' + cls, src: '/team-logos/' + id + '.png', alt: '', onerror: (e) => e.target.remove() });
export const gameNames = (ids) => ids.map(gameTag).join(' and ');
// A person's color stripe: the profile's "people" links a calendar (ICAL_URLS name, any case) to a color pair, set on the stage as --p<i>.
// A half-written entry is skipped: displays.json is re-read on reload, and one bad edit must not blank the screen.
export const people = () => (Array.isArray(S.profile.people) ? S.profile.people : []).filter((p) => p && typeof p.calendar === 'string' && p.light && p.dark);
// What a picked person's home shows. Hidden only when every calendar an event is on belongs to another person: Family (the first
// "people" entry), team feeds and unlisted calendars are everyone's.
export function visibleTo(events, who) {
  const mine = String(who || '').toLowerCase();
  const persons = people().slice(1).map((p) => p.calendar.toLowerCase());
  if (persons.indexOf(mine) < 0) return events; // nobody picked, or they have since left "people"
  return events.filter((e) => (e.calendars || [e.calendarName || '']).some((n) => { const c = String(n).toLowerCase(); return c === mine || persons.indexOf(c) < 0; }));
}
// An event on several people's calendars (server foldShared: `calendars`) gets one 4px stripe each, side by side 3px apart,
// in "people" order (Family first): board SharedEvents, option A.
// A just-saved event pulses once: only renders during its 600 ms animation get the class, so later redraws don't replay it.
export const pulse = (e) => (e.saved && Date.now() - e.saved < 600 ? ' pulse' : '');
export const personAttrs = (e, cls) => {
  cls += pulse(e);
  const names = (e.calendars || [e.calendarName || '']).map((n) => String(n).toLowerCase());
  const ix = people().map((p, i) => (names.indexOf(p.calendar.toLowerCase()) >= 0 ? i : -1)).filter((i) => i >= 0);
  if (ix.length < 2) return ix.length ? { class: cls + ' pp', style: '--pc:var(--p' + ix[0] + ')' } : { class: cls };
  // hard stops written twice each: Chrome 61 (the frame) has no two-position stops ("red 0 4px" arrived in Chrome 71)
  const st = ix.map((i, n) => { const c = 'var(--p' + i + ') ', a = n * 7, b = a + 4; return c + a + 'px,' + c + b + 'px,transparent ' + b + 'px,transparent ' + (b + 3) + 'px'; }).join(',');
  return { class: cls + ' pm', style: '--st:linear-gradient(to right,' + st + ');--sw:' + (ix.length * 7 - 3) + 'px' };
};
// Inline style that tints an element in its teams' colors (the stage holds --gc-<id> etc.); a second team makes it a diagonal split.
export const gameStyle = (ids) => {
  const v = (n, id) => 'var(--' + n + '-' + id + ')';
  const b = ids[1] || ids[0];
  return '--gc:' + v('gc', ids[0]) + ';--gs:' + v('gs', ids[0]) + ';--gon:' + v('gon', ids[0]) + ';--gc2:' + v('gc', b) + ';--gs2:' + v('gs', b);
};

// The pale tint of a color pair: the profile's own `soft` if it gives one (the mockup values), else mixed toward the card color.
const soft = (c, dark) => { const m = dark ? 'dark' : 'light'; return (c.soft && c.soft[m]) || mix(c[m], dark ? '#18222A' : '#FFFFFF', dark ? 0.16 : 0.14); };
const onOf = (ac) => (contrast(ac, '#FFFFFF') >= contrast(ac, '#0B1220') ? '#FFFFFF' : '#0B1220');
// Night layout: the card color of .t-dark.dim in app.css. The accent is darkened toward black, but stays 4.5:1 on that card and its tint
// (the tint at night is the card color) and under its own text color.
const NIGHT_SF = '#0A0F13';
const nightOf = (c) => { for (let t = 0.62; t < 1; t += 0.02) { const x = mix(c, '#000000', t); if (contrast(x, NIGHT_SF) >= 4.5 && contrast(x, onOf(x)) >= 4.5) return x; } return c; };

// One accent per theme; a game-day override swaps it (per theme), and a holiday (S.season, see season.js) beats the game day.
// Neutrals come from CSS (.t-light / .t-dark); the long holiday seasons swap in their own.
// Every team's colors are also set as --gc-<id> / --gs-<id> / --gon-<id> for tinting game days on the week and month.
// night (the dark night layout): class dim, the night neutrals from app.css (no season neutrals) and a darkened accent and people colors.
export function applyTheme(stage, dark, night) {
  night = !!(dark && night);
  const g = game();
  const c = S.season || g || S.profile.accent;
  const ac = night ? nightOf(c.dark) : c[dark ? 'dark' : 'light'];
  stage.className = dark ? 't-dark' + (night ? ' dim' : '') : 't-light';
  stage.style.setProperty('--ac', ac);
  stage.style.setProperty('--soft', night ? NIGHT_SF : soft(c, dark)); // no tinted chips at night; the card color keeps accent and muted readable on it
  stage.style.setProperty('--on', onOf(ac));
  const sn = !night && S.season && S.season[dark ? 'darkNeutrals' : 'neutrals'];
  ['bg', 'sf', 'alt', 'ln', 'mu'].forEach((n) => {
    const v = sn && sn[n];
    if (v) stage.style.setProperty('--' + n, v); else stage.style.removeProperty('--' + n);
  });
  people().forEach((p, i) => {
    const pc = night ? mix(p.dark, '#000000', 0.62) : p[dark ? 'dark' : 'light'];
    stage.style.setProperty('--p' + i, pc);
    stage.style.setProperty('--pon' + i, onOf(pc));
  });
  const gd = S.profile.gameDay || {};
  for (const id in gd) {
    const tc = gd[id][dark ? 'dark' : 'light'];
    stage.style.setProperty('--gc-' + id, tc);
    stage.style.setProperty('--gs-' + id, soft(gd[id], dark));
    stage.style.setProperty('--gon-' + id, onOf(tc));
  }
}
