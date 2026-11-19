import { h, keyOf, addKey, dow, dayNum, eventsOn, evTime, fmtTime, MONTHS_LONG, DAYS, pad } from '../util.js';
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
  if (!params.events) {
    // fetch once, then re-render this same view
    calendar(gridStart, gridEnd).then((ev) => { if (N.params === params) { params.events = ev; N.render(); } }, () => { if (N.params === params) { params.events = []; N.render(); } });
  }
  const events = params.events || [];
  const cells = [];
  for (let i = 0; i < rows * 7; i++) {
    const k = addKey(gridStart, i);
    const out = k.slice(0, 7) !== ym;
    const evs = out ? [] : eventsOn(events, k);
    cells.push(h('button', { class: 'btn cell' + (out ? ' out' : '') + (k === today ? ' today' : ''), type: 'button', 'aria-label': k, onclick: () => daySheet(k, events) },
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
      clock()),
    h('div', { class: 'wdrow' }, DAYS.map((d) => h('div', { class: 'wd' }, d))),
    h('div', { class: 'mgrid', style: '--rows:' + rows }, cells));
}
