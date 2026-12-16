import { h, keyOf, addKey, dayLabel, deg, longDate, bucketByDay, evTime, fmtTime, clockParts, cardTimes, evEndKey, gameStarts, dayEntries, cardLines } from '../util.js';
import { dayIcon, nightIcon } from '../icons.js';
import { S, now, setChecked, weatherOf } from '../store.js';
import { N, go, closeSheet } from '../nav.js';
import { wico, clock, pill, roundBtn, box, sortedOpen, problems, oldNote, weatherOld, calDown } from './shared.js';
import { gameLabel, games, isGame, gameTag, gameNames, gameStyle, gameLogo, teamTint, personAttrs } from '../theme.js';
import { eventSheet, dinnerSheet, problemsSheet } from './sheets.js';
import { SEASON_ICONS } from '../season-icons.js';

// The next timed event within 2 hours, else one going on now that ends today (a trip ending Sunday would say "until 3:00" on Friday).
// One about to start beats one already going: "Work 9-5" must not hide the 12:15 Dentist. All-day events and games are skipped (games have their own chip).
// A running event over 4 hours (a work day, a trip) is skipped: "Work now · until 5:00" all day is noise. Before it starts it still shows.
export function nextUp(events, d) {
  const t = d.getTime(), today = keyOf(d), by = (f) => (a, b) => f(a) - f(b);
  const timed = events.filter((x) => !x.allDay && !isGame(x));
  const e = timed.filter((x) => Date.parse(x.start) > t && Date.parse(x.start) - t <= 2 * 36e5).sort(by((x) => Date.parse(x.start)))[0]
    || timed.filter((x) => Date.parse(x.start) <= t && Date.parse(x.end) > t && Date.parse(x.end) - Date.parse(x.start) <= 4 * 36e5 && evEndKey(x) === today).sort(by((x) => -Date.parse(x.start)))[0];
  if (!e) return null;
  const m = Math.ceil((Date.parse(e.start) - t) / 6e4);
  const when = m <= 0 ? 'now · until ' + clockParts(new Date(e.end)).t : 'in ' + (m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : ''));
  return { title: e.title, when };
}

export function chips() {
  const st = S.st, today = keyOf(now());
  const out = [];
  const nu = nextUp(st.calendar.events, now());
  if (nu) out.push(h('span', { class: 'chip next' }, h('span', { class: 'nt' }, nu.title), h('span', null, nu.when))); // first: it is the most urgent thing on the screen
  if (gameLabel()) out.push(h('span', { class: 'chip' }, gameLabel()));
  st.headsUp.forEach((x) => out.push(h('span', { class: 'chip soft' }, x.label)));
  st.countdowns.forEach((c) => {
    const n = Math.round((Date.parse(c.date) - Date.parse(today)) / 864e5);
    if (n >= 0) out.push(h('span', { class: 'chip soft' }, c.label + (n === 0 ? ' today' : n === 1 ? ' tomorrow' : ' in ' + n + ' days')));
  });
  // header has room for two chips; a third would be clipped. The logo is not a chip, so it never takes a slot.
  return (gameLabel() ? [gameLogo(S.game, 'hl')] : []).concat(out.slice(0, 2));
}

function dayCard(k, i, w, g, evs, kick) {
  // a game shows as its team tag with its kickoff time, in time order with the day's events (the feed's titles are long and carry scores);
  // the day view behind the tag lists it in full
  const { shown, hidden } = cardLines(dayEntries(k, evs, g, kick));
  const times = cardTimes(shown.map((x) => (x.game ? x.start && fmtTime(new Date(x.start)) : evTime(x.ev))));
  const d = S.st.dinner;
  const dinner = (d.week && d.week[k]) || (i === 0 ? d.tonight : null);
  const tint = teamTint(g, i === 0);
  // team logos are stickers on the header's top-left corner; with two games the first (priority) team sits in front
  return h('div', { class: 'card day' + (tint ? ' game' : ''), style: tint ? gameStyle(g) : null },
    g.length > 1 && gameLogo(g[1], 'stk lo'), g.length > 0 && gameLogo(g[0], 'stk' + (g.length > 1 ? ' two' : '')),
    h('button', { class: 'btn hd' + (i === 0 ? ' today' : '') + (tint ? ' game' : '') + (tint && g.length > 1 ? ' split' : ''), type: 'button', onclick: () => go('day', { k }) }, // the whole card opens the day; the forecast is the 10-day button
      h('div', { class: 'dn' }, i === 0 && 'Today ', i === 0 && h('span', { 'aria-hidden': 'true' }, '· '), dayLabel(k)), // the dot is hidden from screen readers. Named in words too: on a game week the team colors outshine the blue (a sticker may overlap it: owner's call)
      w ? h('div', { class: 'icp' }, wico(dayIcon(w), 28), h('div', { class: 'tp' }, deg(w.hi) + ' ', h('span', null, deg(w.lo))), wico(nightIcon(w), 28)) // one line: day icon, high, low, night icon
        : h('div', { class: 'icp' }, h('div', { class: 'tp' }, '–'))),
    h('div', { class: 'evs' },
      shown.map((x, j) => x.game
        ? h('button', { class: 'btn evb gtags', type: 'button', 'aria-label': longDate(k) + ', ' + gameNames([x.game]) + (x.start ? ' at ' + fmtTime(new Date(x.start)) : ''), onclick: () => go('day', { k }) },
          x.start && h('div', { class: 't' }, times[j]),
          h('span', { class: 'gtag' + (tint ? '' : ' th'), style: tint ? gameStyle([x.game]) : null }, gameTag(x.game)))
        : h('button', { ...personAttrs(x.ev, 'btn evb'), type: 'button', onclick: () => eventSheet(x.ev) }, h('div', { class: 't' }, times[j]), h('div', { class: 'n' }, x.ev.title))),
      shown.length === 0 && calDown() && h('div', { class: 'evnone' }, 'Calendar not loading'), // not a free day: nothing could be read
      h('button', { class: 'btn moreln', type: 'button', 'data-n': hidden, style: hidden ? null : 'display:none', onclick: () => go('day', { k }) }, '+' + hidden + ' more'), // fitCards may show it
      h('button', { class: 'btn evfill', type: 'button', 'aria-label': longDate(k) + ' details', onclick: () => go('day', { k }) })), // the empty part of the card opens the day too
    dinner ? h('div', { class: 'dinner' }, h('div', { class: 'lab' }, 'Dinner'), h('div', null, dinner))
      : i === 0 && h('button', { class: 'btn dinner add', type: 'button', onclick: () => dinnerSheet(k, null, closeSheet) }, '+ Add dinner')); // Save/Cancel close it, back to the week // today only: same spot and height as the dinner strip it becomes
}

// cardLines counts lines, but a two-line title or a long dinner name leaves less room than that: once the week is on screen, drop the
// latest events of a card that overflows into its "+N more" (games stay, as in cardLines).
export function fitCards(root) {
  [].forEach.call(root.querySelectorAll('.day .evs'), (evs) => {
    const more = evs.querySelector('.moreln');
    while (evs.scrollHeight > evs.clientHeight + 1) {
      const evb = [].slice.call(evs.querySelectorAll('.evb:not(.gtags)')).pop();
      if (!evb) break;
      evb.remove();
      more.dataset.n = +more.dataset.n + 1;
      more.textContent = '+' + more.dataset.n + ' more';
      more.style.display = '';
    }
  });
}

function listCard(list, title) {
  const open = sortedOpen(list);
  const more = open.length - 4;
  return h('div', { class: 'card lcard' },
    h('button', { class: 'btn lhead', type: 'button', onclick: () => go('list', { list }) }, h('span', { class: 'lab' }, title), h('span', null, more > 0 ? '+' + more + ' more ›' : 'Open ›')),
    h('div', { class: 'mini' }, open.slice(0, 4).map((it) =>
      h('button', { class: 'btn', type: 'button', onclick: () => setChecked(list, it.id, true) }, box(false), h('span', { class: 'txt' }, it.content)))));
}

// One red pill for whatever is wrong: the note itself when there is one, a count when there are more; a tap lists them with what to do.
export function problemsPill() {
  const p = problems();
  return p.length > 0 && h('button', { class: 'btn pill warnp', type: 'button', onclick: () => problemsSheet(p) },
    h('span', { class: 'dot' }), h('span', { class: 't' }, p.length === 1 ? p[0] : p.length + ' problems'), h('span', null, '›')); // an element, so .pill spaces it and it never shrinks away
}

export function home(dark) {
  const st = S.st, today = keyOf(now());
  const w = {};
  weatherOf(st).daily.forEach((x) => { w[x.date] = x; });
  const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addKey(today, i));
  const gm = games(st.calendar.events), kick = gameStarts(st.calendar.events);
  const byDay = bucketByDay(st.calendar.events.filter((e) => !isGame(e)), days[0], days[6]); // Intl date lookups once per event, not per day
  const old = oldNote();
  return h('div', { class: 'screen' + (old ? ' old' : weatherOld() ? ' wold' : '') },
    h('div', { class: 'hdr' },
      h('h1', null, 'Next 7 days'),
      S.season && h('span', { class: 'ico season', html: SEASON_ICONS[S.season.id] }), // the holiday's picture, beside the title
      h('div', { class: 'grow hs', style: 'overflow:hidden;margin-left:16px' }, problemsPill(), chips()), // the alert first: when the slot is too narrow, a countdown or next-up chip is what gets cut
      pill('cal', 'Month', () => go('month')),
      pill('cloud', '10-day', () => go('forecast')),
      roundBtn(dark ? 'sun' : 'moon', dark ? 'Switch to light theme' : 'Night mode', () => N.toggleTheme()),
      clock()),
    h('div', { class: 'week' }, days.map((k, i) => dayCard(k, i, w[k], gm[k] || [], byDay[k] || [], kick))),
    h('div', { class: 'lists' }, listCard('groceries', 'Groceries'), listCard('todos', 'To do')),
    old);
}
