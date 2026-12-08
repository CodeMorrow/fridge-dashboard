import { h, keyOf, addKey, deg, parts, bucketByDay, evTime, longDate, monthDay, DAYS, dow } from '../util.js';
import { wx, wxNight, dayIcon, nightIcon, labelOf } from '../icons.js';
import { S, now, weatherOf } from '../store.js';
import { go } from '../nav.js';
import { wico, openItems, staleNote } from './shared.js';
import { SEASON_ICONS } from '../season-icons.js';

// Simple, dark idle layout. Next up = what's left today, else "Coming up": the next three days grouped by date,
// an empty day folded into its date line. At most ROWS event rows; the rest become "+N more".
const ROWS = 4;
function nextUp(d) {
  const today = keyOf(d), ev = S.st.calendar.events;
  const left = (bucketByDay(ev, today, today)[today] || []).filter((e) => e.allDay || new Date(e.end) > d);
  if (left.length) return { label: 'Next up · Later today', rows: (left.length <= ROWS ? left : left.slice(0, ROWS - 1)).map(evRow), more: left.length <= ROWS ? 0 : left.length - ROWS + 1 };
  const from = addKey(today, 1), byDay = bucketByDay(ev, from, addKey(today, 3));
  const rows = []; let n = 0, more = 0;
  [0, 1, 2].forEach((i) => {
    const k = addKey(from, i), list = byDay[k] || [], date = (i ? '' : 'Tomorrow, ') + DAYS[dow(k)] + ' ' + monthDay(k);
    if (n >= ROWS) { more += list.length; return; }
    rows.push(h('div', { class: 'nday' }, list.length ? date : date + ' · nothing planned'));
    list.forEach((e) => { if (n < ROWS) { rows.push(evRow(e)); n++; } else more++; });
  });
  return { label: 'Coming up', rows, more };
}
const evRow = (e) => h('div', { class: 'nrow' }, h('span', { class: 't' }, evTime(e)), h('span', { class: 'n' }, e.title));

const stat = (label, value, grow) => h('div', { class: 'card', style: 'flex:' + (grow || 1) + ' 1 0;min-width:0' }, h('div', { class: 'lab2' }, label), h('div', { class: 'v' }, value));

export function night() {
  const st = S.st, d = now(), p = parts(d), today = keyOf(d);
  const nu = nextUp(d);
  const wx0 = weatherOf(st);
  const cur = wx0.current; // missing weather: dashes, not a crash
  const clear = cur.code <= 1;
  const daily = wx0.daily;
  const dinKey = p.h >= 17 ? addKey(today, 1) : today;
  const dinLabel = p.h >= 17 ? 'Dinner tomorrow' : p.h < 6 ? 'Dinner today' : 'Dinner tonight';
  const dinner = (st.dinner.week && st.dinner.week[dinKey]) || (dinKey === today && st.dinner.tonight); // none: the box is left out
  const left = openItems('groceries').length, todo = openItems('todos').length;
  const week = [1, 2, 3].map((i) => daily[i]).filter(Boolean);
  return h('div', { class: 'screen', style: 'padding:28px 36px', onclick: () => go('home') },
    h('div', { class: 'night' },
      h('div', { class: 'grow vs', style: '--g:14px' },
        h('div', { class: 'none', style: 'position:relative' },
          S.season && h('span', { class: 'ico season night', html: SEASON_ICONS[S.season.id] }),
          h('div', { class: 'bigclock js-clock' }, h('b', { class: 'js-t' }), h('small', { class: 'js-ap' })),
          h('div', { style: 'font-size:28px;color:var(--mu);margin-top:6px' }, longDate(today)),
          staleNote()),
        h('div', { class: 'card grow', style: 'padding:22px 28px;border-radius:22px' },
          h('div', { class: 'lab', style: 'font-size:16px' }, nu.label),
          h('div', { style: 'margin-top:8px' },
            nu.rows,
            nu.more > 0 && h('button', { class: 'btn nrow', type: 'button', style: 'width:100%', onclick: (e) => { e.stopPropagation(); go('home'); } },
              h('span', { class: 'n', style: 'color:var(--ac);font-weight:700' }, '+' + nu.more + ' more ›'))))),
      h('div', { class: 'vs none', style: '--g:14px;width:400px' },
        h('div', { class: 'card grow vs', style: 'padding:22px 26px;border-radius:22px;--g:0' },
          h('div', { class: 'lab', style: 'font-size:16px' }, 'Right now'),
          h('div', { class: 'hs grow', style: '--g:18px' }, wico(cur.icon || wxNight(cur.code), 84), h('div', { style: 'font-size:104px;font-weight:700;line-height:1' }, cur.temp == null ? '–' : Math.round(cur.temp) + '°')),
          h('div', { style: 'font-size:28px;font-weight:700' }, cur.temp == null ? '' : cur.icon ? labelOf(cur.icon) : clear ? 'Clear' : wx(cur.code)[1]),
          h('div', { style: 'font-size:20px;color:var(--mu)' }, cur.hi == null && cur.lo == null ? '' : 'High ' + deg(cur.hi) + ' · Low ' + deg(cur.lo))),
        h('div', { class: 'strip' }, week.map((w) => h('div', { class: 'card' },
          h('div', { style: 'font-size:18px;font-weight:700' }, DAYS[dow(w.date)]),
          h('div', { style: 'margin:6px 0;display:flex;justify-content:center' }, h('div', { class: 'icp' }, wico(dayIcon(w), 32), wico(nightIcon(w), 32))),
          h('div', { style: 'font-size:22px;font-weight:700' }, deg(w.hi)),
          h('div', { style: 'font-size:18px;color:var(--mu)' }, deg(w.lo))))))),
    h('div', { class: 'bottom' },
      dinner && stat(dinLabel, dinner, 1.3),
      stat('Groceries', left + (left === 1 ? ' item left' : ' items left')),
      stat('To do', todo + ' open')));
}
