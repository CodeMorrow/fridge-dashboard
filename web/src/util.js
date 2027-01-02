// Tiny DOM helper plus date helpers. Everything is America/Chicago, via Intl only (Chrome 61 safe).
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const k in props) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  add(el, kids);
  return el;
}
function add(el, kids) {
  for (const c of kids) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) add(el, c);
    else el.appendChild(c.nodeType ? c : document.createTextNode(c));
  }
}

const TZ = 'America/Chicago';
const dtf = new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hour12: false });
// a temperature for display; a missing reading is a dash, never the text "null°"
export const deg = (v) => (v == null ? '–' : v + '°');
export const pad = (n) => (n < 10 ? '0' : '') + n;
export function parts(d) {
  const o = {};
  dtf.formatToParts(d).forEach((p) => { o[p.type] = p.value; });
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute };
}
export const keyOf = (d) => { const p = parts(d); return p.y + '-' + pad(p.m) + '-' + pad(p.d); };
const utc = (k) => { const a = k.split('-').map(Number); return new Date(Date.UTC(a[0], a[1] - 1, a[2])); };
export function addKey(k, n) {
  const t = utc(k);
  t.setUTCDate(t.getUTCDate() + n);
  return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate());
}
export const dow = (k) => utc(k).getUTCDay();
export const dayNum = (k) => +k.slice(8);
export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const dayLabel = (k) => DAYS[dow(k)] + ' ' + dayNum(k);
export const monthDay = (k) => MONTHS[+k.slice(5, 7) - 1] + ' ' + dayNum(k);
export const longDate = (k) => DAYS_LONG[dow(k)] + ', ' + MONTHS_LONG[+k.slice(5, 7) - 1] + ' ' + dayNum(k);

export function clockParts(d) {
  const p = parts(d);
  return { t: (p.h % 12 || 12) + ':' + pad(p.mi), ap: p.h < 12 ? 'AM' : 'PM' };
}
export const fmtTime = (d) => { const c = clockParts(d); return c.t + ' ' + c.ap; };
export const minutesOf = (d) => { const p = parts(d); return p.h * 60 + p.mi; };
// The instant the Chicago wall clock reads `min` minutes after midnight on day k (min may run past 24 h into the next day).
// The second pass settles a guess that landed across a daylight-saving change.
export function wallTime(k, min) {
  const a = addKey(k, Math.floor(min / 1440)).split('-').map(Number), want = Date.UTC(a[0], a[1] - 1, a[2], 0, min % 1440);
  let t = want;
  for (let i = 0; i < 2; i++) { const p = parts(new Date(t)); t += want - Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi); }
  return new Date(t);
}

// Calendar events: timed ones carry an offset ISO string; all-day ones are 'YYYY-MM-DD' with an exclusive end.
export const evStartKey = (e) => (e.allDay ? e.start : keyOf(new Date(e.start)));
export const evEndKey = (e) => {
  const k = e.allDay ? addKey(e.end, -1) : keyOf(new Date(new Date(e.end).getTime() - 1));
  return k < evStartKey(e) ? evStartKey(e) : k;
};
const dayOrder = (a, b) => (a.allDay === b.allDay ? new Date(a.start) - new Date(b.start) : a.allDay ? -1 : 1); // all-day first, then by start
export function eventsOn(events, k) {
  return events.filter((e) => evStartKey(e) <= k && k <= evEndKey(e)).sort(dayOrder);
}
// The same answer as eventsOn for every day, but each event's start and end day (an Intl date lookup) is worked out once instead of once
// per day shown: the month grid asks about 42 days. Only days from..to are filled, so a months-long event costs at most the grid.
export function bucketByDay(events, from, to) {
  const map = {};
  events.forEach((e) => {
    const s = evStartKey(e), l = evEndKey(e);
    const last = l < to ? l : to;
    for (let k = s > from ? s : from; k <= last; k = addKey(k, 1)) (map[k] = map[k] || []).push(e);
  });
  for (const k in map) map[k].sort(dayOrder);
  return map;
}
export const evTime = (e) => (e.allDay ? 'All day' : fmtTime(new Date(e.start)));
// A card's times, top to bottom: AM/PM only on the first one and where it switches ("11:30 AM", "12:00 PM", "12:30", "12:00 AM"). null and "All day" pass through.
export const cardTimes = (times) => { let ap = null; return times.map((t) => { const m = t && / ([AP]M)$/.exec(t); if (!m) return t; const same = m[1] === ap; ap = m[1]; return same ? t.slice(0, -3) : t; }); };

// Game days: date key -> team ids, lower priority number first. A game belongs to the local day it starts on (an evening kickoff
// stays on its day). Events carry `team` from the team schedule feeds; the profile's hand-typed gameSchedule [{ date, team }] adds
// to them. Only ids in `teams` count (they are the ones with colors).
export function gamesByDay(events, teams, schedule) {
  const prio = Object.create(null);
  (teams || []).forEach((t) => { prio[t.id] = t.priority == null ? 99 : t.priority; }); // no priority: after the ranked teams
  const map = {}; // date key -> team id -> the best rank of its games that day (an event's own feed may rank below the team's best)
  const put = (k, id, rank) => { if (!(id in prio)) return; const day = (map[k] = map[k] || {}); day[id] = Math.min(id in day ? day[id] : Infinity, rank == null ? prio[id] : rank); };
  (events || []).forEach((e) => { if (e.team) put(evStartKey(e), e.team, e.teamRank); });
  (schedule || []).forEach((g) => put(g.date, g.team));
  for (const k in map) { const day = map[k]; map[k] = Object.keys(day).sort((a, b) => day[a] - day[b]); }
  return map;
}

// The sport emoji of each day's games: "date|team" -> the `sport` of its game events (the server sets it from the feed), each once.
// A hand-typed gameSchedule game has no feed, so none.
export function gameSports(events) {
  const out = {};
  (events || []).forEach((e) => {
    if (!e.team || !e.sport) return;
    const k = evStartKey(e) + '|' + e.team;
    if (!(out[k] || '').includes(e.sport)) out[k] = (out[k] || '') + e.sport;
  });
  return out;
}

// Kickoff times: "date|team" -> the earliest start (ISO) of that team's timed event that day. An all-day game, or one hand-typed in the
// profile's gameSchedule (date only), has none, so it shows no time.
export function gameStarts(events) {
  const out = {};
  (events || []).forEach((e) => {
    if (!e.team || e.allDay) return;
    const k = evStartKey(e) + '|' + e.team;
    if (!(k in out) || Date.parse(e.start) < Date.parse(out[k])) out[k] = e.start;
  });
  return out;
}

// A day's lines on a week card: its events and its games, in time order. An all-day event, or a game with no known time, comes first
// (a game before an all-day event); a game that starts at the same minute as an event comes first. Chrome 61's sort is not stable above
// 10 items, so ties break on the original position.
export function dayEntries(k, evs, ids, kick) {
  const t = (s) => { const n = Date.parse(s); return n === n ? n : -Infinity; }; // an unreadable time counts as unknown, so the sort stays consistent
  const out = evs.map((e, i) => ({ ev: e, at: e.allDay ? -Infinity : t(e.start), i: ids.length + i }));
  ids.forEach((id, i) => { const start = kick[k + '|' + id]; out.push({ game: id, start, at: start ? t(start) : -Infinity, i }); });
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.i - b.i));
}

// Which of a week card's entries show. A day with a game has room for 4 lines; otherwise 3. If there are more, 3 lines show and "+N more" takes
// the rest. Games always show (the card is tinted for them, so a hidden game would be a puzzle); the earliest events fill what is left.
export function cardLines(entries) {
  const games = entries.filter((x) => x.game).length;
  let room = Math.max(0, (entries.length <= (games ? 4 : 3) ? entries.length : 3) - games);
  const shown = entries.filter((x) => x.game || room-- > 0);
  return { shown, hidden: entries.length - shown.length };
}

// How many event lines a month cell shows. A cell has a few lines of room (about 105 px of height in a 5-row month on the 1280x720 stage; a 6-row month
// only 86): game tags come first, and "+N more" counts as a line, so it is never cut off. When tags fill the cell there is no room for either.
// shortcut: sized for the 720 px stage; taller screens just leave blank space. Measure the real height if the frame's stage is ever taller.
export function monthLines(rows, tags, events) {
  const room = Math.max(0, (rows <= 4 ? 3 : rows === 5 ? 2 : 1) - tags);
  const shown = events > room ? Math.max(0, room - 1) : events;
  return { shown, more: room > 0 ? events - shown : 0 };
}

// A month cell's lines: games always show, events fill the room monthLines leaves, all in time order. `more` is the "+N more" count.
// A 6-row month has room for one line: a day with more than one entry (games count) shows only "N events" (`all`); tap the day for them.
export function monthCell(rows, k, evs, ids, kick) {
  if (rows > 5 && ids.length + evs.length > 1) return { lines: [], more: ids.length + evs.length, all: true };
  const { shown, more } = monthLines(rows, ids.length, evs.length);
  let room = shown;
  return { lines: dayEntries(k, evs, ids, kick).filter((x) => x.game || room-- > 0), more };
}

// With `retry`, a Try again button (styled like Undo) runs it. One Save can fail several edits at once: the same message
// while its toast is still up adds its retry to that button instead of stacking a second toast on top.
let open = {}; // by message
export const resetToasts = () => { open = {}; }; // tests: each starts with no Try again showing
export function toast(msg, retry, ms = retry ? 8000 : 4500) {
  const rt = retry && open[msg];
  if (rt) { rt.fns.push(retry); clearTimeout(rt.timer); rt.timer = setTimeout(rt.close, ms); return; } // a late one gets its full time
  const fns = retry ? [retry] : null;
  const close = () => { el.remove(); if (retry && open[msg] && open[msg].el === el) delete open[msg]; };
  const el = retry
    ? h('div', { class: 'toast undo', role: 'status', 'aria-live': 'polite' }, h('span', null, msg),
      h('button', { class: 'btn', type: 'button', onclick: () => { close(); fns.forEach((f) => { try { f(); } catch (e) { console.error(e); } }); } }, 'Try again'))
    : h('div', { class: 'toast', role: 'status', 'aria-live': 'polite' }, msg); // read out by TalkBack, not only seen
  document.getElementById('stage').appendChild(el);
  const timer = setTimeout(close, ms);
  if (retry) open[msg] = { el, fns, close, timer }; // long enough to read a "Couldn't …" from across the kitchen (and reach the button)
}

// A toast with an Undo button and a bar that drains over `ms`. Returns { close } so the caller can remove it early.
export function undoToast(msg, onUndo, ms) {
  const el = h('div', { class: 'toast undo', role: 'status', 'aria-live': 'polite' }, h('span', null, msg),
    h('button', { class: 'btn', type: 'button', onclick: onUndo }, 'Undo'),
    h('div', { class: 'bar', style: 'animation-duration:' + ms + 'ms' }));
  document.getElementById('stage').appendChild(el);
  return { close: () => el.remove() };
}

// "Out of date": say how old the data really is: a time today, or a date and time before that.
export function ageText(asOfIso, nowDate) {
  if (!asOfIso) return 'no data yet';
  const d = new Date(asOfIso);
  return (keyOf(d) === keyOf(nowDate) ? '' : monthDay(keyOf(d)) + ' ') + fmtTime(d);
}
