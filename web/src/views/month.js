import { h, keyOf, gameStarts, gameSports, monthCell, addKey, dow, dayNum, bucketByDay, fmtTime, longDate, MONTHS_LONG, DAYS, pad } from '../util.js';
import { now } from '../store.js';
import { N, go } from '../nav.js';
import { clock, pill, roundBtn, loadCalendar, calDown } from './shared.js';
import { games, isGame, monthTag, gameNames, gameStyle, gameLogo, teamTint, personAttrs, visibleTo } from '../theme.js';
import { whoButton } from './home.js';
import { holidayIdFor, HOLIDAY_NAMES } from '../season.js';
import { SEASON_ICONS } from '../season-icons.js';

const short = (e) => (e.allDay ? e.title : fmtTime(new Date(e.start)).replace(/ [AP]M/, '') + ' ' + e.title);
const shiftMonth = (ym, n) => { const t = (+ym.slice(0, 4)) * 12 + (+ym.slice(5, 7) - 1) + n; return Math.floor(t / 12) + '-' + pad((t % 12) + 1); };

const NONE = []; // one empty list, so the per-fetch buckets below aren't rebuilt on every redraw before the first answer

export function month() {
  const today = keyOf(now());
  const ym = N.params.ym || today.slice(0, 7);
  const first = ym + '-01';
  const gridStart = addKey(first, -dow(first));
  const next = shiftMonth(ym, 1) + '-01';
  const daysIn = Math.round((Date.parse(next) - Date.parse(first)) / 864e5);
  const rows = Math.ceil((dow(first) + daysIn) / 7);
  const gridEnd = addKey(gridStart, rows * 7 - 1);
  const params = N.params;
  loadCalendar(params, gridStart, gridEnd); // a failure says so (params.failed) instead of showing an empty month
  const events = params.events || NONE;
  // once per change, not once per redraw. Entry by entry: store.js edits this list in place, but always swaps an event for a new object
  if (!params.seen || params.who !== N.who || params.seen.length !== events.length || events.some((e, i) => e !== params.seen[i])) {
    params.seen = events.slice();
    params.who = N.who;
    params.byDay = bucketByDay(visibleTo(events, N.who).filter((e) => !isGame(e)), gridStart, gridEnd); // a game shows as its team tag instead
    params.games = games(events);
    params.kick = gameStarts(events);
    params.sports = gameSports(events);
  }
  const cells = [];
  for (let i = 0; i < rows * 7; i++) {
    const k = addKey(gridStart, i);
    const out = k.slice(0, 7) !== ym;
    const evs = out ? [] : params.byDay[k] || [];
    const g = out ? [] : params.games[k] || [];
    const { lines, more, all } = monthCell(rows, k, evs, g, params.kick);
    const hol = out ? null : holidayIdFor(k);
    const tint = teamTint(g, k === today); // a holiday's colors beat the team's on that day; the logos stay
    const past = !out && !tint && k < today; // this month's past days are muted; a past game day keeps its team colors
    cells.push(h('button', { class: 'btn cell' + (out ? ' out' : '') + (k === today ? ' today' : '') + (tint ? ' game' : '') + (past ? ' past' : ''), style: tint ? gameStyle(g) : null,
      type: 'button', 'aria-label': longDate(k) + (hol ? ', ' + HOLIDAY_NAMES[hol] : '') + (g.length ? ', ' + gameNames(g) : '') + (evs.length ? ', ' + evs.length + (evs.length === 1 ? ' event' : ' events') : ''), onclick: () => go('day', { k, from: params }) },
      h('span', { class: 'ci' },
      h('span', { class: 'num' + (k === today ? ' today' : '') }, dayNum(k)),
      (g.length > 0 || hol) && h('span', { class: 'ml' }, hol && h('span', { class: 'ico mhol', html: SEASON_ICONS[hol] }), g.map((id) => gameLogo(id, 'mlg'))), // the holiday's picture, then the team logos
      lines.map((x) => x.game
        ? h('span', { class: 'ev gtag' + (tint ? '' : ' th'), style: tint ? gameStyle([x.game]) : null }, (x.start ? fmtTime(new Date(x.start)).replace(/ [AP]M/, '') + ' ' : '') + monthTag(params.sports, k, x.game))
        : h('span', personAttrs(x.ev, 'ev'), short(x.ev))),
      more > 0 && h('span', { class: 'more' }, all ? more + ' events' : '+' + more + ' more'))));
  }
  const go2 = (n) => () => go('month', { ym: shiftMonth(ym, n) });
  return h('div', { class: 'screen' },
    h('div', { class: 'hdr' },
      pill('left', 'Back', () => go('home')),
      h('h1', { style: 'margin:0 12px 0 16px' }, MONTHS_LONG[+ym.slice(5, 7) - 1] + ' ' + ym.slice(0, 4)),
      roundBtn('left', 'Previous month', go2(-1)),
      roundBtn('right', 'Next month', go2(1)),
      ym === today.slice(0, 7) // on another month the pill goes back to this one; read the clock at the tap: this view can stay open past midnight
        ? pill(null, 'Today', () => { const t = keyOf(now()); go('day', { k: t, from: ym === t.slice(0, 7) ? params : { ym: t.slice(0, 7) } }); })
        : pill(null, 'This month', () => go('month', { ym: keyOf(now()).slice(0, 7) })),
      h('div', { class: 'grow' }),
      (params.failed || params.note || calDown()) && h('span', { class: 'stale wraps' }, params.failed ? "Couldn't load events" : calDown() ? 'Calendar not loading' : params.note), // an empty month is not a free month
      whoButton(true),
      clock()),
    h('div', { class: 'wdrow' }, DAYS.map((d) => h('div', { class: 'wd' }, d))),
    h('div', { class: 'mgrid', style: '--rows:' + rows }, cells));
}
