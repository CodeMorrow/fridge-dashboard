import { h, keyOf, addKey, DAYS, dow, dayLabel, deg, longDate, bucketByDay, evTime, fmtTime, clockParts, cardTimes, evStartKey, evEndKey, minutesOf, gameStarts, gameSports, dayEntries, cardLines } from '../util.js';
import { dayIcon, nightIcon } from '../icons.js';
import { S, now, checkOff, weatherOf } from '../store.js';
import { N, go, closeSheet } from '../nav.js';
import { ico, wico, clock, roundBtn, box, sortedOpen, dueLabel, dated, oldNote, weatherOld, calDown } from './shared.js';
import { game, games, isGame, gameTag, sportTag, gameNames, gameStyle, gameLogo, teamTint, personAttrs, people, visibleTo } from '../theme.js';
import { birthdays, anniversary, party } from '../birthday.js';
import { eventSheet, dinnerSheet, problemsPill, menuSheet, whoSheet } from './sheets.js';
import { SEASON_ICONS, SPARKLES } from '../season-icons.js';

const inTime = (m) => 'in ' + (m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : ''));

// The next timed event within 2 hours, else one going on now that ends today (a trip ending Sunday would say "until 3:00" on Friday).
// One about to start beats one already going: "Work 9-5" must not hide the 12:15 Dentist. All-day events and games are skipped (games have their own logo and tag).
// A running event over 4 hours (a work day, a trip) is skipped: "Work now · until 5:00" all day is noise. Before it starts it still shows.
export function nextUp(events, d) {
  const t = d.getTime(), today = keyOf(d), by = (f) => (a, b) => f(a) - f(b);
  const timed = events.filter((x) => !x.allDay && !isGame(x));
  const e = timed.filter((x) => Date.parse(x.start) > t && Date.parse(x.start) - t <= 2 * 36e5).sort(by((x) => Date.parse(x.start)))[0]
    || timed.filter((x) => Date.parse(x.start) <= t && Date.parse(x.end) > t && Date.parse(x.end) - Date.parse(x.start) <= 4 * 36e5 && evEndKey(x) === today).sort(by((x) => -Date.parse(x.start)))[0];
  if (!e) return null;
  const m = Math.ceil((Date.parse(e.start) - t) / 6e4);
  const when = m <= 0 ? 'now · until ' + clockParts(new Date(e.end)).t : inTime(m);
  return { title: e.title, when, at: Date.parse(e.start) };
}

// Today's next game that has not started: { id, at, when }, or null.
function nextGame(events, d) {
  const today = keyOf(d), kick = gameStarts(events);
  const g = (games(events)[today] || []).map((id) => ({ id, at: Date.parse(kick[today + '|' + id]) })).filter((x) => x.at > d.getTime()).sort((a, b) => a.at - b.at)[0];
  return g ? { ...g, when: inTime(Math.ceil((g.at - d.getTime()) / 6e4)) } : null;
}

// From 7 PM: tomorrow's first timed event, else its first all-day one. Games have their own tag.
function tomorrowFirst(events, d) {
  if (minutesOf(d) < 19 * 60) return null;
  const k = addKey(keyOf(d), 1);
  const list = bucketByDay(events.filter((e) => !isGame(e)), k, k)[k] || [];
  const starting = list.filter((e) => evStartKey(e) === k);
  return starting.filter((e) => !e.allDay)[0] || starting[0] || null;
}

// What to do about a warning that is in force; other warnings show their name and time only.
const ADVICE = { 'Tornado Warning': 'Go to the basement now', 'Severe Thunderstorm Warning': 'Stay indoors', 'Blizzard Warning': 'Stay off the roads', 'Flash Flood Warning': 'Don’t drive through water' };

// The server's alerts that are not over, worded: a warning is the banner, else a watch or advisory is the header chip.
export function weatherAlerts(alerts, d) {
  const live = (alerts || []).filter((a) => !(Date.parse(a.ends) <= d.getTime()));
  const word = (a) => {
    const later = Date.parse(a.onset) > d.getTime(), at = new Date(later ? a.onset : a.ends || NaN);
    const day = at.getTime() && keyOf(at) !== keyOf(d) ? DAYS[dow(keyOf(at))] + ' ' : '';
    const name = a.event.charAt(0) + a.event.slice(1).toLowerCase(); // "Severe thunderstorm warning"
    return { event: a.event, title: name, when: at.getTime() ? (later ? 'from ' : 'until ') + day + fmtTime(at) : '', advice: (!later && ADVICE[a.event]) || '' };
  };
  const inForce = (a) => !(Date.parse(a.onset) > d.getTime());
  const warnings = live.filter((a) => /Warning$/.test(a.event));
  const warn = warnings.filter(inForce)[0] || warnings[0]; // one in force beats a worse one that starts later
  const rest = live.filter((a) => !/Warning$/.test(a.event));
  // no chip while a warning is in force; one that only starts later must not hide today's tornado watch
  const other = !(warn && inForce(warn)) && (rest.filter((a) => /Watch$/.test(a.event))[0] || rest[0]);
  return { banner: warn ? word(warn) : null, chip: other ? word(other) : null };
}
export const weatherChip = (c) => h('span', { class: 'chip next wx' }, ico('warn', 18, 2.4), h('span', { class: 'nt' }, c.title), h('span', null, c.when));

export function chips() {
  const st = S.st, today = keyOf(now());
  const out = [];
  const mine = visibleTo(st.calendar.events, N.who); // anniversary, birthdays and games stay everyone's
  const nu = nextUp(mine, now()), ng = nextGame(st.calendar.events, now());
  const gameChip = ng && h('span', { class: 'chip soft' }, gameTag(ng.id) + ' ' + ng.when);
  const gameSoon = ng && ng.at - now().getTime() <= 2 * 36e5 && !(nu && nu.at <= ng.at); // a game this close is the next event: ahead of the heads-ups
  const wxc = weatherAlerts(st.alerts, now()).chip;
  const watch = wxc && /Watch$/.test(wxc.event); // a watch is ahead of everything; an advisory (often a day or two long) must not hide what is next
  if (watch) out.push(weatherChip(wxc));
  if (gameSoon) out.push(gameChip);
  if (nu) out.push(h('span', { class: 'chip next' }, h('span', { class: 'nt' }, nu.title), h('span', null, nu.when))); // first: it is the most urgent thing on the screen
  if (wxc && !watch) out.push(weatherChip(wxc));
  st.headsUp.forEach((x) => out.push(h('span', { class: 'chip soft' }, x.label)));
  if (ng && !gameSoon) out.push(gameChip);
  const an = anniversary(st.calendar.events, today);
  if (an) out.push(h('span', { class: 'chip gold' }, an));
  const bd = birthdays(st.calendar.events, today);
  if (bd.length) out.push(h('span', { class: 'chip soft' }, 'Happy birthday, ' + bd.join(' and ') + '!'));
  const tm = tomorrowFirst(mine, now());
  if (tm) out.push(h('span', { class: 'chip next' }, h('span', { class: 'nt' }, tm.title), h('span', null, 'tomorrow' + (tm.allDay ? '' : ' ' + fmtTime(new Date(tm.start))))));
  st.countdowns.forEach((c) => {
    const n = Math.round((Date.parse(c.date) - Date.parse(today)) / 864e5);
    if (n >= 0) out.push(h('span', { class: 'chip soft' }, c.label + (n === 0 ? ' today' : n === 1 ? ' tomorrow' : ' in ' + n + ' days')));
  });
  // one chip only, the most pressing of the above (two were cut with "…"). The logo and the problem pill are not chips.
  return (game() ? [gameLogo(S.game, 'hl')] : []).concat(out.slice(0, 1));
}

function dayCard(k, i, w, g, evs, kick, sp) {
  // a game shows as its team tag with its kickoff time, in time order with the day's events (the feed's titles are long and carry scores);
  // the day view behind the tag lists it in full
  const { shown, hidden } = cardLines(dayEntries(k, evs, g, kick));
  const times = cardTimes(shown.map((x) => (x.game ? x.start && fmtTime(new Date(x.start)) : evTime(x.ev))));
  const d = S.st.dinner;
  const dinner = (d.week && d.week[k]) || (i === 0 ? d.tonight : null);
  const gold = i === 0 && !!anniversary(S.st.calendar.events, k); // unfiltered: it may be on the other person's calendar
  const tint = !gold && teamTint(g, i === 0); // our anniversary outshines a game day; the logo and tag stay
  // team logos are stickers on the header's top-left corner; with two games the first (priority) team sits in front
  return h('div', { class: 'card day' + (i === 0 ? ' today' : '') + (tint ? ' game' : '') + (gold ? ' gold' : ''), style: tint ? gameStyle(g) : null },
    gold && h('span', { class: 'ico spark', 'aria-hidden': 'true', html: SPARKLES }),
    g.length > 1 && gameLogo(g[1], 'stk lo'), g.length > 0 && gameLogo(g[0], 'stk' + (g.length > 1 ? ' two' : '')),
    h('button', { class: 'btn hd' + (i === 0 ? ' today' : '') + (tint ? ' game' : '') + (tint && g.length > 1 ? ' split' : ''), type: 'button', onclick: () => go('day', { k }) }, // the whole card opens the day; the forecast is in the menu
      h('div', { class: 'dn' }, i === 0 && 'Today ', i === 0 && h('span', { 'aria-hidden': 'true' }, '· '), dayLabel(k)), // the dot is hidden from screen readers. Named in words too: on a game week the team colors outshine the blue (a sticker may overlap it: owner's call)
      w ? h('div', { class: 'icp' }, wico(dayIcon(w), 28), h('div', { class: 'tp' }, deg(w.hi) + ' ', h('span', null, deg(w.lo))), wico(nightIcon(w), 28)) // one line: day icon, high, low, night icon
        : h('div', { class: 'icp' }, h('div', { class: 'tp' }, '–'))),
    h('div', { class: 'evs' },
      shown.map((x, j) => x.game
        ? h('button', { class: 'btn evb gtags', type: 'button', 'aria-label': longDate(k) + ', ' + gameNames([x.game]) + (x.start ? ' at ' + fmtTime(new Date(x.start)) : ''), onclick: () => go('day', { k }) },
          x.start && h('div', { class: 't' }, times[j]),
          h('span', { class: 'gtag' + (tint ? '' : ' th'), style: tint ? gameStyle([x.game]) : null }, sportTag(sp, k, x.game)))
        : h('button', { ...personAttrs(x.ev, 'btn evb'), type: 'button', onclick: () => eventSheet(x.ev) }, h('div', { class: 't' }, times[j]), h('div', { class: 'n' }, x.ev.title))),
      shown.length === 0 && calDown() && h('div', { class: 'evnone' }, 'Calendar not loading'), // not a free day: nothing could be read
      h('button', { class: 'btn moreln', type: 'button', 'data-n': hidden, style: hidden ? null : 'display:none', onclick: () => go('day', { k }) }, '+' + hidden + ' more'), // fitCards may show it
      h('button', { class: 'btn evfill', type: 'button', 'aria-label': longDate(k) + ' details', onclick: () => go('day', { k }) })), // the empty part of the card opens the day too
    dinner ? h('div', { class: 'dinner' }, h('div', { class: 'lab' }, 'Dinner'), h('div', null, dinner))
      : i === 0 && h('button', { class: 'btn dinner add', type: 'button', onclick: () => dinnerSheet(k, null, closeSheet) }, '+ Add dinner')); // Save/Cancel close it, back to the week // today only: same spot and height as the dinner strip it becomes
}

// cardLines counts lines, but a two-line title or a long dinner name leaves less room than that: once the week is on screen, drop the
// latest events of a card that overflows into its "+N more" (games stay, as in cardLines). Then any room left goes to cut titles and
// the dinner name, a line at a time.
export function fitCards(root) {
  [].forEach.call(root.querySelectorAll('.day .evs'), (evs) => {
    const more = evs.querySelector('.moreln');
    const dinner = evs.parentNode.querySelector('.dinner');
    const texts = [].slice.call(evs.parentNode.querySelectorAll('.evb .n, .dinner .lab + div'));
    texts.forEach((t) => { t.style.webkitLineClamp = ''; }); // a refit (fonts arrived) starts over
    if (dinner) dinner.classList.remove('one');
    const over = () => [evs, dinner].some((el) => el && el.scrollHeight > el.clientHeight + 1); // a card with no events squeezes the dinner box instead
    while (over()) {
      const evb = [].slice.call(evs.querySelectorAll('.evb:not(.gtags)')).pop();
      if (!evb) break;
      evb.remove();
      more.dataset.n = +more.dataset.n + 1;
      more.textContent = '+' + more.dataset.n + ' more';
      more.style.display = '';
    }
    // only game tags left and "+N more" still under the dinner strip: that card's dinner name goes back to one line
    if (dinner && over()) { dinner.classList.add('one'); return; }
    for (let grew = true; grew;) {
      grew = false;
      texts.forEach((t) => {
        if (!t.isConnected || t.scrollHeight <= t.clientHeight + 1) return;
        const was = t.style.webkitLineClamp;
        t.style.webkitLineClamp = (+was || 2) + 1; // 2: the stylesheet's
        if (over()) t.style.webkitLineClamp = was; else grew = true;
      });
    }
  });
}

// A checked row leaves at once and the next slides under the finger: a double tap must not check that one off too (and make the first
// final, since a second check-off ends the first's Undo).
const DOUBLE_MS = 500;
let checkedAt = 0;
const tapCheck = (list, id) => { if (Math.abs(Date.now() - checkedAt) < DOUBLE_MS) return; checkedAt = Date.now(); checkOff(list, id); };

function listCard(list, title) {
  const todos = list === 'todos', first = todos ? dated() : [];
  const open = first.concat(sortedOpen(list).filter((i) => first.indexOf(i) < 0));
  const shown = todos ? 2 : 4, more = open.length - shown; // to-dos: one column, so names and due tags fit
  return h('div', { class: 'card lcard' },
    h('button', { class: 'btn lhead', type: 'button', onclick: () => go('list', { list }) }, h('span', { class: 'lab' }, title), h('span', null, more > 0 ? '+' + more + ' more ›' : 'Open ›')),
    h('div', { class: 'mini' + (todos ? ' one' : '') }, open.slice(0, shown).map((it) => {
      const row = [box(false), h('span', { class: 'txt' }, it.content)];
      const tag = todos && dueLabel(it.due);
      // the wrapping span: Chrome 61 can't lay out a button's children with flex
      return h('button', { class: 'btn', type: 'button', onclick: () => tapCheck(list, it.id) },
        todos ? h('span', { class: 'row' }, row, tag && h('span', { class: 'duetag' + (tag[1] ? ' now' : '') }, tag[0])) : row);
    })));
}

// The header's middle: the problem pill, then the chip. Beside a weather watch or advisory the pill is only its dot, so the watch's name fits.
export function headerSlot() {
  const row = chips();
  return [problemsPill(row.some((c) => / wx$/.test(c.className)))].concat(row);
}

// "Everyone ▾" opens the picker; with someone picked it is their color and "Name ✕", and a tap clears. Fixed width, so it never moves.
// Month has no picker: it asks for the picked button only.
export function whoButton(pickedOnly) {
  const all = people();
  if (all.length < 3) return false; // Family and at most one person: nothing to choose
  const i = all.findIndex((p, n) => n > 0 && p.calendar === N.who);
  if (i < 0) return !pickedOnly && h('button', { class: 'btn pill who', type: 'button', 'aria-label': 'Whose schedule', onclick: whoSheet }, h('span', null, 'Everyone'), h('span', { 'aria-hidden': 'true' }, '▾'));
  return h('button', { class: 'btn pill who sel', type: 'button', style: '--wc:var(--p' + i + ');--won:var(--pon' + i + ')', 'aria-label': 'Showing ' + N.who + '. Show everyone', onclick: () => { N.who = null; N.render(); (document.querySelector('.hdr .who') || document.querySelector('.hdr .pill')).focus(); } }, // Month's button is gone after: Back
    h('span', { class: 'wn' }, N.who), h('span', { 'aria-hidden': 'true' }, '✕'));
}

export function home(dark) {
  const st = S.st, today = keyOf(now());
  const w = {};
  weatherOf(st).daily.forEach((x) => { w[x.date] = x; });
  const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addKey(today, i));
  const gm = games(st.calendar.events), kick = gameStarts(st.calendar.events), sp = gameSports(st.calendar.events);
  const byDay = bucketByDay(visibleTo(st.calendar.events, N.who).filter((e) => !isGame(e)), days[0], days[6]); // Intl date lookups once per event, not per day
  const old = oldNote();
  const warn = weatherAlerts(st.alerts, now()).banner;
  return h('div', { class: 'screen' + (old ? ' old' : weatherOld() ? ' wold' : '') },
    h('div', { class: 'hdr' },
      h('h1', null, 'Next 7 days'),
      S.season && h('span', { class: 'ico season', html: SEASON_ICONS[S.season.id] }), // the holiday's picture, beside the title
      h('div', { class: 'grow hs', style: 'overflow:hidden;margin-left:16px' }, headerSlot()), // the alert first: when the slot is too narrow, its text is cut before the chip
      whoButton(),
      roundBtn('menu', 'Menu', () => menuSheet(dark)),
      clock()),
    warn && h('div', { class: 'wxb', role: 'alert' }, ico('warn', 28, 2.4), h('span', null, warn.title + ' ' + warn.when), warn.advice && h('span', { class: 'adv' }, warn.advice)),
    h('div', { class: 'week' }, days.map((k, i) => dayCard(k, i, w[k], gm[k] || [], byDay[k] || [], kick, sp))),
    h('div', { class: 'lists' }, listCard('groceries', 'Groceries'), listCard('todos', 'To do')),
    birthdays(st.calendar.events, today).length > 0 && party(),
    old);
}
