import { h, keyOf, addKey, dow, dayNum, bucketByDay, fmtTime, longDate, MONTHS_LONG, DAYS, pad } from '../util.js';
import { now, calendar } from '../store.js';
import { N, go } from '../nav.js';
import { clock, pill, roundBtn } from './shared.js';
import { daySheet } from './sheets.js';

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
  if ((!params.events || Date.now() - params.at > 300000) && !params.loading) {
    // fetch, then re-render this same view; if it fails, say so instead of showing an empty month
    params.loading = true;
    const done = (ev, failed) => { params.loading = false; params.at = failed ? Date.now() - 270000 : Date.now(); // a failure is retried at the next refresh, not in 5 minutes
      params.events = ev; params.failed = failed; if (N.params === params) N.render(); };
    calendar(gridStart, gridEnd).then((ev) => done(ev, false), () => done(params.events || [], true));
  }
  const events = params.events || [];
  if (params.byDayOf !== events) { params.byDayOf = events; params.byDay = bucketByDay(events, gridStart, gridEnd); } // once per fetch, not once per redraw
  const cells = [];
  for (let i = 0; i < rows * 7; i++) {
    const k = addKey(gridStart, i);
    const out = k.slice(0, 7) !== ym;
    const evs = out ? [] : params.byDay[k] || [];
    cells.push(h('button', { class: 'btn cell' + (out ? ' out' : '') + (k === today ? ' today' : ''), type: 'button', 'aria-label': longDate(k), onclick: () => daySheet(k, events) },
      h('span', { class: 'num' + (k === today ? ' today' : '') }, dayNum(k)),
      evs.slice(0, 2).map((e) => h('span', { class: 'ev' }, short(e))),
      evs.length > 2 && h('span', { class: 'more' }, '+' + (evs.length - 2) + ' more')));
  }
  const go2 = (n) => () => go('month', { ym: shiftMonth(ym, n) });
  return h('div', { class: 'screen' },
    h('div', { class: 'hdr' },
      pill('left', 'Back', () => go('home')),
      h('h1', { style: 'margin:0 12px 0 14px' }, MONTHS_LONG[+ym.slice(5, 7) - 1] + ' ' + ym.slice(0, 4)),
      roundBtn('left', 'Previous month', go2(-1)),
      roundBtn('right', 'Next month', go2(1)),
      pill(null, 'Today', () => go('month')),
      h('div', { class: 'grow' }),
      params.failed && h('span', { class: 'stale' }, "Couldn't load events"),
      clock()),
    h('div', { class: 'wdrow' }, DAYS.map((d) => h('div', { class: 'wd' }, d))),
    h('div', { class: 'mgrid', style: '--rows:' + rows }, cells));
}
