import { h, keyOf, addKey, dow, deg, longDate, fmtTime, minutesOf, eventsOn } from '../util.js';
import { dayIcon, wxText } from '../icons.js';
import { S, now, weatherOf } from '../store.js';
import { N, go, closeSheet } from '../nav.js';
import { ico, wico, clock, pill, roundBtn, loadCalendar, calDown } from './shared.js';
import { eventSheet, eventForm, dinnerSheet } from './sheets.js';
import { games, isGame, gameTag, gameStyle, gameLogo, teamTint, people, personAttrs } from '../theme.js';
import { holidayIdFor } from '../season.js';
import { SEASON_ICONS } from '../season-icons.js';

// shortcut: assumes the 1280x720 frame's timeline height (about 560 px); a taller screen only makes short events taller than needed
const TL_PX = 560, TAP_PX = 56, STRIP_PX = 81; // STRIP_PX: the all-day strip (one row: 56 chip + 12 + 12 + 1 line, app.css .adstrip) takes that much of the timeline

// Day k's timed events as boxes on an hour scale: a = start, b = end, in minutes after midnight (cut at the day's edges). The scale is
// 7 AM-10 PM, widened by whole hours to fit. A box is drawn at least a tap target tall, so boxes that overlap as drawn sit side by side.
// A timed event that covers the whole day (a trip) is not a box: it goes with the all-day ones.
export function dayLayout(events, k) {
  const boxes = [], allDay = [];
  eventsOn(events, k).forEach((e) => {
    if (e.allDay) return allDay.push(e);
    const s = keyOf(new Date(e.start)), en = keyOf(new Date(e.end));
    const a = s < k ? 0 : minutesOf(new Date(e.start)), b = en > k ? 1440 : minutesOf(new Date(e.end));
    if (a === 0 && b === 1440 && s < k) return allDay.push(e);
    boxes.push({ e, a, b: Math.max(b, a) });
  });
  const h0 = Math.min(420, Math.floor(Math.min.apply(null, boxes.map((x) => x.a).concat(1440)) / 60) * 60);
  const h1 = Math.max(1320, Math.ceil(Math.max.apply(null, boxes.map((x) => x.b).concat(0)) / 60) * 60);
  const min = (h1 - h0) * TAP_PX / (TL_PX - (allDay.length ? STRIP_PX : 0));
  boxes.forEach((x) => { x.top = Math.min(x.a, h1 - min); x.v = Math.max(x.b, x.top + min); }); // a late short event is drawn upward from the scale's end
  boxes.sort((x, y) => x.top - y.top || y.v - x.v);
  let group = [], cols = [], end = -1;
  const flush = () => { group.forEach((x) => { x.cols = cols.length; }); group = []; cols = []; };
  boxes.forEach((x) => {
    if (x.top >= end) flush();
    let c = cols.findIndex((t) => t <= x.top);
    if (c < 0) { c = cols.length; cols.push(0); }
    cols[c] = x.v; x.col = c; end = Math.max(end, x.v);
    group.push(x);
  });
  flush();
  return { boxes, allDay, h0, h1 };
}

const hourText = (m) => { const hr = (m / 60) % 24; return (hr % 12 || 12) + (hr < 12 ? ' AM' : ' PM'); };

export function day() {
  const p = N.params, today = keyOf(now()), k = p.k || today;
  const sun = addKey(k, -dow(k)); // the whole week, so stepping through it asks the server (which parses each feed per range) once
  loadCalendar(p, sun, addKey(sun, 6)); // a failed first read leaves p.events unset: the month's or home's events show
  const shown = () => p.events || (p.from && p.from.events && p.from.events.length ? p.from.events : null) || S.st.calendar.events;
  const events = shown(); // the month's (unless it never loaded: a failed later refresh keeps its good list) or home's events until the day's own arrive
  const { boxes, allDay, h0, h1 } = dayLayout(events, k);
  const pct = (m) => ((m - h0) / (h1 - h0)) * 100 + '%';
  const nowMin = k === today ? minutesOf(now()) : k < today ? 1440 : -1;
  const hours = [];
  for (let m = h0; m <= h1; m += 60) hours.push(m);
  const w = weatherOf(S.st).daily.filter((x) => x.date === k)[0];
  const d = S.st.dinner, dinner = (d.week && d.week[k]) || (k === today ? d.tonight : null);
  // an edit shows at once here and on the month it came from. A function: a sheet opened before the day's own read answered must
  // still edit the list drawn when Save or Delete is tapped, not the one shown when it opened
  const arrays = () => [shown(), p.from && p.from.events];
  const open = (e) => () => eventSheet(e, null, arrays);
  const step = (n) => () => go('day', { k: addKey(k, n), from: p.from });
  // holiday picture and team logos after the date; a game's tag in team colors, or the holiday tint for today on a holiday (as on the week card)
  const g = games(events)[k] || [], tint = teamTint(g, k === today), hol = holidayIdFor(k);
  return h('div', { class: 'screen' },
    h('div', { class: 'hdr' },
      pill('left', 'Back', () => (p.from ? go('month', p.from) : go('home'))),
      h('h1', { class: 'cut', style: 'margin-left:20px' }, longDate(k)),
      hol && h('span', { class: 'ico dhol', html: SEASON_ICONS[hol] }),
      g.map((id) => gameLogo(id, 'hl')),
      roundBtn('left', 'Previous day', step(-1)),
      k === today ? h('span', { class: 'chip soft' }, 'Today') : pill(null, 'Today', () => go('day', { k: keyOf(now()), from: p.from })), // read the clock at the tap
      roundBtn('right', 'Next day', step(1)),
      h('div', { class: 'grow' }),
      (p.failed || p.note || calDown()) && h('span', { class: 'stale' }, p.failed ? "Couldn't load events" : calDown() ? 'Calendar not loading' : p.note), // an empty day is not a free day
      clock()),
    h('div', { class: 'hs grow', style: '--g:16px;align-items:stretch;flex:1 1 0;min-height:0' },
      h('div', { class: 'card grow tlc', style: 'display:flex;flex-direction:column' },
        allDay.length > 0 && h('div', { class: 'adstrip js-scroll' }, h('span', { class: 'lab' }, 'All day'), // js-scroll: a refresh keeps a swiped strip where it was (main.js)
          allDay.map((e) => h('button', { ...personAttrs(e, 'btn chip2 adc'), type: 'button', onclick: open(e) }, h('span', { class: 'adi' }, h('span', { class: 't' }, e.title))))), // the flex row in a span: Chrome 61 lays out no flex children in a button
        h('div', { class: 'tl', style: 'flex:1 1 0;height:auto' },
          hours.map((m) => h('div', { class: 'hrl', style: 'top:' + pct(m), 'aria-hidden': 'true' }, h('span', null, hourText(m)))),
          boxes.map((x) => { const pa = personAttrs(x.e, 'btn tev' + (x.b <= nowMin ? ' past' : ''));
            const tag = isGame(x.e) && g.indexOf(x.e.team) >= 0; // only a game of that day's teams is tagged; the label says what the screen shows
            const when = fmtTime(new Date(x.e.start)) + ' – ' + fmtTime(new Date(x.e.end));
            return h('button', { class: pa.class, type: 'button', onclick: open(x.e), 'aria-label': (tag ? gameTag(x.e.team) + ', ' : '') + x.e.title + ', ' + when,
              style: (pa.style ? pa.style + ';' : '') + 'top:' + pct(x.top) + ';height:' + ((x.v - x.top) / (h1 - h0)) * 100 + '%;left:' + (x.col / x.cols) * 100 + '%;width:' + 100 / x.cols + '%' },
              tag && h('span', { class: 'gtag' + (tint ? '' : ' th'), style: tint ? gameStyle([x.e.team]) : null }, gameTag(x.e.team)),
              h('b', null, x.e.title), h('span', { class: 'mu' }, when)); }),
          nowMin >= h0 && nowMin <= h1 && k === today && h('div', { class: 'nowl', style: 'top:' + pct(nowMin) }))),
      h('div', { class: 'vs', style: 'width:300px;flex:none;--g:12px' },
        w && h('div', { class: 'card side' }, h('div', { class: 'lab' }, 'Weather'),
          h('div', { class: 'hs', style: '--g:12px' }, wico(dayIcon(w), 40), h('span', { class: 'dtp' }, deg(w.hi) + ' ', h('span', { class: 'mu' }, deg(w.lo)))),
          h('div', { class: 'mu' }, wxText(w) + (w.precipChance ? ' · ' + w.precipChance + '% rain' : ''))),
        h('div', { class: 'card side' }, h('div', { class: 'lab' }, 'Dinner'),
          dinner ? h('div', { class: 'v' }, dinner) : h('div', { class: 'mu' }, 'Nothing planned'),
          h('button', { class: 'btn pillb', type: 'button', onclick: () => dinnerSheet(k, null, closeSheet) }, dinner ? 'Change' : '+ Add dinner')),
        people().length > 0 && h('button', { class: 'btn act pri', type: 'button', onclick: () => eventForm(k, null, null, closeSheet, closeSheet, arrays) }, ico('plus', 26, 2.4), 'Add event')))); // accent, right under the cards: grey at the bottom it read as disabled
}
