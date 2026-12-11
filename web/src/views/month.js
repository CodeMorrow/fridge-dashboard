import { h, keyOf, gameStarts, monthCell, addKey, dow, dayNum, bucketByDay, fmtTime, longDate, MONTHS_LONG, DAYS, pad } from '../util.js';
import { now, calendar, calVersion } from '../store.js';
import { N, go } from '../nav.js';
import { clock, pill, roundBtn } from './shared.js';
import { daySheet } from './sheets.js';
import { games, isGame, gameTag, gameNames, gameStyle, gameLogo, teamTint, personAttrs } from '../theme.js';
import { holidayIdFor, HOLIDAY_NAMES } from '../season.js';
import { SEASON_ICONS } from '../season-icons.js';

const short = (e) => (e.allDay ? e.title : fmtTime(new Date(e.start)).replace(/ [AP]M/, '') + ' ' + e.title);
const shiftMonth = (ym, n) => { const t = (+ym.slice(0, 4)) * 12 + (+ym.slice(5, 7) - 1) + n; return Math.floor(t / 12) + '-' + pad((t % 12) + 1); };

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
  if ((!params.events || Date.now() - params.at > 300000 || params.v !== calVersion()) && !params.loading) {
    params.v = calVersion();
    // fetch, then re-render this same view; if it fails, say so instead of showing an empty month
    params.loading = true;
    const done = (ev, failed) => { params.loading = false; params.at = failed ? Date.now() - 270000 : Date.now(); // a failure is retried at the next refresh, not in 5 minutes
      params.events = ev; params.failed = failed;
      if (N.params === params) { N.render(); const k = params.openDay; params.openDay = null; if (k && !failed) daySheet(k, ev); } }; // Today from another month: show that day once its events are in
    calendar(gridStart, gridEnd).then((ev) => done(ev, false), () => done(params.events || [], true));
  }
  const events = params.events || [];
  if (params.byDayOf !== events || params.n !== events.length) { // once per fetch, not once per redraw (or after a delete or its Undo)
    params.byDayOf = events; params.n = events.length;
    params.byDay = bucketByDay(events.filter((e) => !isGame(e)), gridStart, gridEnd); // a game shows as its team tag instead
    params.games = games(events);
    params.kick = gameStarts(events);
  }
  const cells = [];
  for (let i = 0; i < rows * 7; i++) {
    const k = addKey(gridStart, i);
    const out = k.slice(0, 7) !== ym;
    const evs = out ? [] : params.byDay[k] || [];
    const g = out ? [] : params.games[k] || [];
    const { lines, more } = monthCell(rows, k, evs, g, params.kick);
    const hol = out ? null : holidayIdFor(k);
    const tint = teamTint(g, k === today); // a holiday's colors beat the team's on that day; the logos stay
    const past = !out && !tint && k < today; // this month's past days are muted; a past game day keeps its team colors
    cells.push(h('button', { class: 'btn cell' + (out ? ' out' : '') + (k === today ? ' today' : '') + (tint ? ' game' : '') + (past ? ' past' : ''), style: tint ? gameStyle(g) : null,
      type: 'button', 'aria-label': longDate(k) + (hol ? ', ' + HOLIDAY_NAMES[hol] : '') + (g.length ? ', ' + gameNames(g) : '') + (evs.length ? ', ' + evs.length + (evs.length === 1 ? ' event' : ' events') : ''), onclick: () => daySheet(k, events) },
      h('span', { class: 'ci' },
      h('span', { class: 'num' + (k === today ? ' today' : '') }, dayNum(k)),
      (g.length > 0 || hol) && h('span', { class: 'ml' }, hol && h('span', { class: 'ico mhol', html: SEASON_ICONS[hol] }), g.map((id) => gameLogo(id, 'mlg'))), // the holiday's picture, then the team logos
      lines.map((x) => x.game
        ? h('span', { class: 'ev gtag' + (tint ? '' : ' th'), style: tint ? gameStyle([x.game]) : null }, (x.start ? fmtTime(new Date(x.start)).replace(/ [AP]M/, '') + ' ' : '') + gameTag(x.game))
        : h('span', personAttrs(x.ev, 'ev'), short(x.ev))),
      more > 0 && h('span', { class: 'more' }, '+' + more + ' more'))));
  }
  const go2 = (n) => () => go('month', { ym: shiftMonth(ym, n) });
  return h('div', { class: 'screen' },
    h('div', { class: 'hdr' },
      pill('left', 'Back', () => go('home')),
      h('h1', { style: 'margin:0 12px 0 16px' }, MONTHS_LONG[+ym.slice(5, 7) - 1] + ' ' + ym.slice(0, 4)),
      roundBtn('left', 'Previous month', go2(-1)),
      roundBtn('right', 'Next month', go2(1)),
      pill(null, 'Today', () => { const t = keyOf(now()); return ym === t.slice(0, 7) ? daySheet(t, params.events || []) : go('month', { openDay: t }); }), // read the clock at the tap: this view can stay open past midnight
      h('div', { class: 'grow' }),
      params.failed && h('span', { class: 'stale' }, "Couldn't load events"),
      clock()),
    h('div', { class: 'wdrow' }, DAYS.map((d) => h('div', { class: 'wd' }, d))),
    h('div', { class: 'mgrid', style: '--rows:' + rows }, cells));
}
