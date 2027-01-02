import { h, keyOf, addKey, deg, parts, bucketByDay, evTime, longDate, monthDay, DAYS, dow } from '../util.js';
import { wx, wxNight, dayIcon, nightIcon, labelOf } from '../icons.js';
import { S, now, weatherOf } from '../store.js';
import { go } from '../nav.js';
import { weatherAlerts, weatherChip } from './home.js';
import { ico, wico, openItems, dueSoon, staleNote, attentionNotes, oldNote, calDown } from './shared.js';
import { SEASON_ICONS } from '../season-icons.js';
import { isGame, gameTag } from '../theme.js';

// Simple, dark idle layout. Next up = what's left today, then tomorrow if it fits; else "Coming up": the next three days grouped by date,
// an empty day folded into its date line. Both fill the space of 4 rows + "+N more" (5 rows at the 1280x720 stage).
const ROWS = 4;
// shortcut: room is counted in half rows (an .nrow is 57px, an .nday date line about 27px); measure the DOM if either grows.
const ROOM = 2 * (ROWS + 1);
export function comingUp(d, notes = 0) {
  const today = keyOf(d), ev = S.st.calendar.events;
  const left = (bucketByDay(ev, today, today)[today] || []).filter((e) => e.allDay || new Date(e.end) > d);
  if (left.length) {
    const max = Math.max(1, Math.min(ROWS, Math.floor((ROOM - notes) / 2))), cut = left.length > max; // header notes shrink the card
    if (cut && max === 1) return { label: 'Next up · +' + (left.length - 1) + ' more', rows: [evRow(left[0])], more: 0 }; // no room for both: the event wins, the count moves up
    const rows = (cut ? left.slice(0, max - 1) : left).map(evRow);
    return { label: 'Next up · Later today', rows: cut ? rows : rows.concat(tomorrowRows(addKey(today, 1), ROOM - 2 * rows.length - notes)), more: cut ? left.length - max + 1 : 0 };
  }
  const from = addKey(today, 1), byDay = bucketByDay(ev, from, addKey(today, 3));
  const days = [0, 1, 2].map((i) => { const k = addKey(from, i); return { date: (i ? '' : 'Tomorrow, ') + DAYS[dow(k)] + ' ' + monthDay(k), list: byDay[k] || [] }; });
  if (days.every((x) => !x.list.length)) return { label: 'Coming up', rows: [], more: 0, empty: longDate(addKey(today, 3)) }; // one line, not three empty date lines in a big box
  const size = ROOM - notes; // header notes shrink the card
  const all = days.reduce((n, x) => n + 1 + 2 * x.list.length, 0) <= size; // everything fits: no "+N more" needed
  let room = all ? size : size - 2, more = 0;
  const rows = [];
  days.forEach((x) => {
    if (more || room < (x.list.length ? 3 : 1)) { more += x.list.length; return; } // a day was cut short, or no room for its date line and a row
    rows.push(h('div', { class: 'nday' }, x.list.length ? x.date : x.date + ' · nothing planned'));
    room -= 1;
    x.list.forEach((e) => { if (room >= 2) { rows.push(evRow(e)); room -= 2; } else more++; });
  });
  const first = days.find((x) => x.list.length), total = days.reduce((n, x) => n + x.list.length, 0);
  if (more === total) return { label: first.date + (total > 1 ? ' · +' + (total - 1) + ' more' : ''), rows: [evRow(first.list[0])], more: 0 }; // not even one row fit: show it, the heading carries the rest
  return { label: 'Coming up', rows, more };
}
// Under today's events: tomorrow's, as many as fit; its heading (one row high) counts the rest.
function tomorrowRows(k, room) {
  const list = bucketByDay(S.st.calendar.events, k, k)[k] || [], fit = Math.floor(room / 2) - 1;
  if (!list.length || fit < 1) return [];
  const rest = list.length - fit;
  return [h('div', { class: 'ntm' }, 'Tomorrow, ' + longDate(k).split(',')[0] + (rest > 0 ? ' · +' + rest + ' more' : '')), ...list.slice(0, fit).map(evRow)];
}
// a game shows as its team tag, as on home and month (the feed's titles are long and carry scores)
const evRow = (e) => h('div', { class: 'nrow' }, h('span', { class: 't' }, evTime(e)), h('span', { class: 'n' }, isGame(e) ? gameTag(e.team) : e.title));

const stat = (label, value, grow) => h('div', { class: 'card', style: 'flex:' + (grow || 1) + ' 1 0;min-width:0' }, h('div', { class: 'lab2' }, label), h('div', { class: 'v' }, value));

export function night() {
  const st = S.st, d = now(), p = parts(d), today = keyOf(d);
  const notes = [...staleNote(), ...attentionNotes()]; // each takes about half a row from the card below
  const trash = st.headsUp.find((x) => x.banner); // the server words it: trash, recycling, yard waste
  const wxa = weatherAlerts(st.alerts, d), warn = wxa.banner;
  // Under a warning banner there is no room for a second one or for a chip: the trash reminder and the watch become one-line notes.
  // With more than three notes the watch is a note too, with no warning: its chip's own row pushes the card off.
  const noted = !!wxa.chip && (!!warn || notes.length > 3);
  // In half rows: the warning banner takes four, the trash banner three, a chip two, each of those notes one.
  const nu = comingUp(d, notes.length + (warn ? 4 + (trash ? 1 : 0) + (noted ? 1 : 0) : (trash ? 3 : 0) + (noted ? 1 : wxa.chip ? 2 : 0)));
  const wx0 = weatherOf(st);
  const cur = wx0.current; // missing weather: dashes, not a crash
  const clear = cur.code <= 1;
  const daily = wx0.daily;
  const dinKey = p.h >= 17 ? addKey(today, 1) : today;
  const dinLabel = p.h >= 17 ? 'Dinner tomorrow' : p.h < 6 ? 'Dinner today' : 'Dinner tonight';
  const dinner = (st.dinner.week && st.dinner.week[dinKey]) || (dinKey === today && st.dinner.tonight); // none: the box is left out
  const left = openItems('groceries').length, todo = openItems('todos').length;
  const soon = dueSoon(), due = soon.filter((i) => i.due <= today), named = due.length ? due : soon; // today's and overdue first, else tomorrow's
  const dueWord = !named.length ? null : !due.length ? 'due tomorrow' : due.every((i) => i.due < today) ? 'overdue' : 'due today';
  // By date, not position: weather fetched before midnight still starts with yesterday until the next refresh.
  const td = daily.find((x) => x.date === today) || {}, week = daily.filter((x) => x.date > today).slice(0, 3);
  const lines = [...notes, noted && h('div', { class: 'stale' }, wxa.chip.title + ' ' + wxa.chip.when), warn && trash && h('div', { class: 'trashn' }, trash.banner)].filter(Boolean);
  const old = oldNote();
  return h('div', { class: 'screen' + (old ? ' old' : ''), style: 'padding:28px 36px', onclick: () => go('home') },
    h('button', { class: 'btn pill kbonly', type: 'button' }, 'Back to Home'), // for a keyboard or switch: its click reaches the screen's
    h('div', { class: 'night' },
      h('div', { class: 'grow vs', style: '--g:16px' },
        h('div', { class: 'none', style: 'position:relative' },
          S.season && h('span', { class: 'ico season night', html: SEASON_ICONS[S.season.id] }),
          h('div', { class: 'bigclock js-clock' }, h('b', { class: 'js-t' }), h('small', { class: 'js-ap' })),
          h('div', { style: 'font-size:28px;color:var(--mu);margin-top:8px' }, longDate(today)),
          !noted && wxa.chip && h('div', { class: 'wxn' }, weatherChip(wxa.chip)),
          h('div', { class: 'notes' + (lines.length > 3 ? ' many' : '') }, lines)), // every note shows: none may hide behind another. Many share lines, or they push the card off
        warn && h('div', { class: 'wxb night none', role: 'alert' }, h('div', null, ico('warn', 30, 2.4), warn.title + ' ' + warn.when), warn.advice && h('div', { class: 'adv' }, warn.advice)),
        !warn && trash && h('div', { class: 'trashb none' }, ico('trash', 40, 2), trash.banner),
        h('div', { class: 'card' + (nu.empty ? ' none' : ' grow'), style: 'padding:24px 28px;border-radius:22px' }, // nothing planned: the card shrinks to its one line
          h('div', { class: 'lab', style: 'font-size:16px' }, nu.label),
          h('div', { style: 'margin-top:8px' },
            nu.empty && (calDown() ? h('div', { style: 'font-size:28px;font-weight:500' }, 'Calendar not loading') // nothing could be read: not a free week
              : [h('div', { style: 'font-size:28px;font-weight:500' }, 'Nothing planned'), h('div', { style: 'font-size:20px;color:var(--mu);margin-top:8px' }, 'through ' + nu.empty)]),
            nu.rows,
            nu.more > 0 && h('button', { class: 'btn nrow', type: 'button', style: 'width:100%', onclick: (e) => { e.stopPropagation(); go('home'); } },
              h('span', { class: 'n', style: 'color:var(--ac);font-weight:700' }, '+' + nu.more + ' more ›'))))),
      h('div', { class: 'vs none', style: '--g:16px;width:400px' },
        h('div', { class: 'card grow vs', style: 'padding:24px 28px;border-radius:22px;--g:0' },
          h('div', { class: 'lab', style: 'font-size:16px' }, 'Right now'),
          h('div', { class: 'hs grow', style: '--g:16px' }, wico(cur.icon || wxNight(cur.code), 84), h('div', { style: 'font-size:104px;font-weight:700;line-height:1' }, cur.temp == null ? '–' : Math.round(cur.temp) + '°')),
          h('div', { style: 'font-size:28px;font-weight:700' }, cur.temp == null ? '' : cur.icon ? labelOf(cur.icon) : clear ? 'Clear' : wx(cur.code)[1]),
          h('div', { style: 'font-size:20px;color:var(--mu)' }, td.hi == null && td.lo == null ? '' : 'High ' + deg(td.hi) + ' · Low ' + deg(td.lo))),
        h('div', { class: 'strip' }, week.map((w) => h('div', { class: 'card' },
          h('div', { style: 'font-size:18px;font-weight:700' }, DAYS[dow(w.date)]),
          h('div', { style: 'margin:8px 0;display:flex;justify-content:center' }, h('div', { class: 'icp' }, wico(dayIcon(w), 32), wico(nightIcon(w), 32))),
          h('div', { style: 'font-size:22px;font-weight:700' }, deg(w.hi)),
          h('div', { style: 'font-size:18px;color:var(--mu)' }, deg(w.lo))))))),
    h('div', { class: 'bottom' },
      dinner && stat(dinLabel, dinner, 1.3),
      stat('Groceries', left + (left === 1 ? ' item left' : ' items left')),
      dueWord ? stat(['To do · ', h('b', { class: 'duenow' }, dueWord)], named.length === 1 ? named[0].content : named.length + ' to-dos') : stat('To do', todo + ' open')),
    old);
}
