import { h, toast, fmtTime, evStartKey, evEndKey, longDate, monthDay, keyOf, addKey, minutesOf, wallTime, parts, DAYS, dow } from '../util.js';
import { S, now, rename, setDue, setSection, remove, find, findOrGone, setDinner, saveEvent, removeEvent } from '../store.js';
import { N, go, openSheet, closeSheet } from '../nav.js';
import { ico, dueLabel } from './shared.js';
import { isGame, people } from '../theme.js';

const closeBtn = () => h('button', { class: 'btn act pri', type: 'button', style: 'width:100%', onclick: closeSheet }, 'Close');
const kv = (k, v) => v && h('div', { class: 'kv' }, h('b', null, k), v);

const personOf = (name) => people().filter((p) => p.calendar.toLowerCase() === String(name || '').toLowerCase())[0];
// Only people's own calendars change on the frame, never a team schedule. A shared (folded) event changes every copy (server `also`).
const editable = (e) => !isGame(e) && !!e.uid && !!personOf(e.calendarName);
const shortDate = (k) => DAYS[dow(k)] + ', ' + monthDay(k);
const ridDay = (rid) => (rid.length === 10 ? rid : keyOf(new Date(rid)));
// A repeating event: what the server accepts. One instance can't move to another person, and the whole series keeps its weekday,
// so "all" needs the day this one was first given (an instance already moved to another day can only change by itself).
export const repeatChoices = (ev, toOther, day) => ({ one: !toOther, all: day === ridDay(ev.rid) });
// A form's time of day and length (or all-day length). Sending a new one for a whole series makes Google undo its single-day changes
// and bring back its deleted days, so the "all" choice warns when this differs from the event's own (d.t0).
export const timeKey = (d) => (d.allDay ? 'day' + d.len : d.s + '-' + d.e);

// What to do about each problem (home's red pill). The notes come from staleText() and the server's attention(); matched by how they start.
// Written for the family, not the owner: no mini, server or file names (the owner's fix steps are in deploy/OPERATIONS.md and deploy/CHECKLIST.md).
const FIXES = [[/^Offline|out of date ·/i, "The screen shows the last good data and catches up on its own. If it's still like this tomorrow, tell John."],
  [/^Calendar not loading/, "The calendar can't be read right now, so a day may look free when it isn't. Check your phone. If it's still like this tomorrow, tell John."],
  [/^Some events missing/, 'A calendar did not answer; everything else is up to date. It usually fixes itself.'],
  [/^Can't add or change events/, 'Use the calendar app on your phone for now. Tell John.'], // server attention(): Google sign-in expired
  [/^Lists may be behind/, 'Something checked off on one may not show on the other yet. Tell John.'], // Todoist refused the token
  [/^The nightly backup/, 'Nothing is lost. Tell John.']];
export function problemsSheet(list) {
  const fix = (t) => (FIXES.filter((f) => f[0].test(t))[0] || [])[1];
  openSheet(h('div', { class: 'sheet', style: 'width:760px' }, h('h2', null, list.length === 1 ? 'Something needs fixing' : list.length + ' things need fixing'),
    list.map((t) => h('div', { class: 'prob' }, h('span', { class: 'dot' }), h('div', null, h('b', null, t), fix(t) && h('div', { class: 'mu' }, fix(t))))),
    closeBtn()));
}

// A question with Cancel and the given [label, class, action] buttons.
function askSheet(title, text, btns, cancel, warn) {
  openSheet(h('div', { class: 'sheet', style: 'width:640px' }, h('h2', null, title), h('div', { class: 'kv', style: 'color:var(--mu)' }, text),
    warn && h('div', { class: 'kv warn', style: 'margin-top:8px;font-weight:600' }, warn),
    h('div', { class: 'hs', style: 'margin-top:16px;--g:16px' }, h('div', { class: 'grow' }),
      h('button', { class: 'btn act sec', type: 'button', onclick: cancel }, 'Cancel'),
      btns.filter(Boolean).map((b) => h('button', { class: 'btn act ' + b[1], type: 'button', onclick: b[2] }, b[0])))));
}

// The event lists on screen when an edit is sent (the state's always): read then, since the view may have redrawn from newer data.
const onScreen = (arrays) => [S.st.calendar.events].concat(arrays ? arrays() : []);
// Confirm, then delete with an Undo toast. `arrays()`: the event lists on screen now, so the event leaves them at once.
function confirmDelete(ev, done, cancel, arrays) {
  const del = (scope) => { removeEvent(ev, scope, onScreen(arrays)); done(); };
  if (!ev.rid) return askSheet('Delete ' + ev.title + '?', shortDate(evStartKey(ev)) + (ev.allDay ? '' : ' · ' + fmtTime(new Date(ev.start))) + ' · ' + personOf(ev.calendarName).calendar + "'s calendar", [['Delete', 'dng', () => del(null)]], cancel);
  const day = 'Just ' + monthDay(evStartKey(ev));
  askSheet('Delete ' + ev.title + '?', 'It repeats. Delete just this one, or every one?', [[day, 'dng', () => del('one')], ['All of them', 'dng', () => del('all')]], cancel);
}

// Add (ev null, on day k) or edit an event. Save and Delete go to `done` (where it all started), Cancel to `cancel`.
// `d` carries the choices across a trip to the keyboard. Events made here never repeat.
export function eventForm(k, ev, d, done, cancel, arrays) {
  if (!d) {
    if (ev) {
      const s = ev.allDay ? 540 : minutesOf(new Date(ev.start)), ms = Date.parse(ev.end) - Date.parse(ev.start), k0 = evStartKey(ev), end = new Date(ev.end);
      // the end as wall-clock minutes from the start day (not start + real minutes: across a DST change those differ by an hour)
      const e = ev.allDay ? s + 60 : Math.round((Date.parse(keyOf(end)) - Date.parse(k0)) / 864e5) * 1440 + minutesOf(end);
      d = { title: ev.title, who: personOf(ev.calendarName).calendar, day: k0, allDay: ev.allDay, s, e, len: ev.allDay ? Math.max(1, Math.round(ms / 864e5)) : 1 };
      d.t0 = timeKey(d);
    } else {
      const t = now(), s = k === keyOf(t) ? Math.min(1380, (parts(t).h + 1) * 60) : 540; // today: the next whole hour; another day: 9 AM
      d = { title: '', who: people()[0].calendar, day: k, allDay: false, s, e: s + 60, len: 1 };
    }
  }
  let scrim;
  const redraw = () => { scrim.replaceChild(build(), scrim.firstChild); scrim.focus(); }; // the tapped chip is gone: keep focus in the sheet
  const set = (f) => () => { f(); redraw(); };
  const here = { view: N.view, params: N.params };
  const again = (x) => { go(here.view, here.params); eventForm(k, ev, x, done, cancel, arrays); };
  const openKeyboard = () => go('keyboard', { title: 'Event name', text: d.title, goLabel: 'Done', onDone: (t) => again(Object.assign({}, d, { title: t })), onCancel: () => again(d) });

  const save = () => {
    const title = d.title.trim();
    if (!title) return toast('Type a name first');
    const body = Object.assign({ calendar: d.who, title }, d.allDay ? { allDay: true, start: d.day, end: addKey(d.day, d.len) }
      : { allDay: false, start: wallTime(d.day, d.s).toISOString(), end: wallTime(d.day, d.e).toISOString() });
    if (!ev) { saveEvent('POST', body, onScreen(arrays)); return done(); }
    const send = (scope) => { saveEvent('PATCH', Object.assign(body, { calendar: ev.calendarName, uid: ev.uid, rid: ev.rid || null, to: d.who, scope, also: ev.also }), onScreen(arrays), ev); done(); };
    if (!ev.rid) return send(null);
    const c = repeatChoices(ev, d.who !== personOf(ev.calendarName).calendar, d.day);
    if (!c.one && !c.all) return toast("A repeating event can't change its day and person at once");
    askSheet('Change ' + title, c.one && c.all ? 'It repeats. Change just this one, or every one?' : c.one ? 'It repeats. A new day changes just this one.' : 'It repeats. Another person takes every one.',
      [c.one && ['Just ' + monthDay(evStartKey(ev)), c.all ? 'sec' : 'pri', () => send('one')], c.all && ['All of them', 'pri', () => send('all')]], () => again(d),
      c.all && timeKey(d) !== d.t0 && 'A new time for all of them undoes changes made to single days, and deleted days come back.');
  };

  const row = (lab, kids) => h('div', { class: 'hs', style: 'align-items:center' }, h('span', { class: 'lab2', style: 'width:76px;flex:none' }, lab), kids);
  const step = (v, w, a, b, la, lb, fa, fb) => [h('button', { class: 'btn round', type: 'button', 'aria-label': la, style: 'font-size:28px', onclick: set(fa) }, a),
    h('span', { style: 'width:' + w + 'px;text-align:center;font-size:22px;font-weight:600' }, v),
    h('button', { class: 'btn round', type: 'button', 'aria-label': lb, style: 'font-size:28px', onclick: set(fb) }, b)];
  const moveStart = (n) => { const s = Math.max(0, Math.min(1425, d.s + n)); d.e += s - d.s; d.s = s; }; // the length stays
  const clock = (m) => fmtTime(wallTime(d.day, m)) + (m >= 1440 ? ' next day' : '');
  const ps = people();

  function build() {
    return h('div', { class: 'sheet' },
      h('div', { class: 'hs' }, h('h2', { class: 'grow' }, ev ? 'Edit event' : 'New event'),
        h('button', { class: 'btn round', type: 'button', 'aria-label': 'Close', style: 'border:0;background:none', onclick: cancel }, ico('x', 28, 2.4))),
      h('div', { class: 'sbody vs', style: '--g:16px' },
        h('button', { class: 'btn input', type: 'button', style: 'width:100%;' + (d.title ? '' : 'color:var(--mu)'), onclick: openKeyboard }, d.title || 'Type a name…'),
        row('Who', ps.map((p, i) => h('button', { class: 'btn chip2' + (p.calendar === d.who ? ' sel' : ''), 'aria-pressed': String(p.calendar === d.who), type: 'button', style: 'border-left:6px solid var(--p' + i + ');padding-left:16px', onclick: set(() => { d.who = p.calendar; }) }, p.calendar))),
        row('Day', step(shortDate(d.day) + (d.allDay && d.len > 1 ? ' to ' + monthDay(addKey(d.day, d.len - 1)) : ''), d.allDay && d.len > 1 ? 280 : 180, '‹', '›', 'Day before', 'Day after',
          () => { d.day = addKey(d.day, -1); }, () => { d.day = addKey(d.day, 1); })),
        row('Starts', [d.allDay ? h('span', { style: 'width:262px;text-align:center;font-size:22px;font-weight:600' }, '–')
          : step(clock(d.s), 150, '−', '+', 'Start earlier', 'Start later', () => moveStart(-15), () => moveStart(15)),
        h('div', { class: 'grow' }),
        h('button', { class: 'btn chip2' + (d.allDay ? ' sel' : ''), 'aria-pressed': String(d.allDay), type: 'button', onclick: set(() => { d.allDay = !d.allDay; }) }, 'All day')]),
        !d.allDay && row('Ends', step(clock(d.e), 150, '−', '+', 'End earlier', 'End later', () => { d.e = Math.max(d.s + 15, d.e - 15); }, () => { d.e += 15; }))),
      h('div', { class: 'hs', style: 'margin-top:16px' },
        ev && h('button', { class: 'btn act dng quiet', type: 'button', onclick: () => confirmDelete(ev, done, () => again(d), arrays) }, ico('trash', 26, 2), 'Delete'),
        h('div', { class: 'grow' }),
        h('button', { class: 'btn act sec', type: 'button', onclick: cancel }, 'Cancel'),
        h('button', { class: 'btn act pri', type: 'button', onclick: save }, 'Save')));
  }
  scrim = openSheet(build());
}

// `back` is where a Save or Delete goes (the day sheet it came from, or the week); `arrays()` gives the event lists on screen.
export function eventSheet(e, back, arrays) {
  back = back || closeSheet;
  const reopen = () => eventSheet(e, back, arrays);
  const s = evStartKey(e), en = evEndKey(e);
  const when = longDate(s) + (en !== s ? ' to ' + monthDay(en) : '') + (e.allDay ? ' · All day' : ' · ' + fmtTime(new Date(e.start)) + ' to ' + fmtTime(new Date(e.end)));
  openSheet(h('div', { class: 'sheet' }, h('h2', null, e.title),
    h('div', { class: 'sbody vs', style: '--g:16px' }, kv('When', when), kv('Where', e.location), kv(e.calendars ? 'Calendars' : 'Calendar', (e.calendars || [e.calendarName]).join(', ')), kv('Notes', e.notes)), // scrolls if the notes are long; Close stays put
    editable(e) ? h('div', { class: 'hs', style: 'margin-top:16px' },
      h('button', { class: 'btn act dng quiet', type: 'button', onclick: () => confirmDelete(e, back, reopen, arrays) }, ico('trash', 26, 2), 'Delete'),
      h('div', { class: 'grow' }),
      h('button', { class: 'btn act sec', type: 'button', onclick: () => eventForm(s, e, null, back, reopen, arrays) }, ico('pencil', 26, 2), 'Edit'),
      h('button', { class: 'btn act pri', type: 'button', onclick: closeSheet }, 'Close'))
      : closeBtn()));
}

export function dinnerSheet(k, draft, back) {
  const old = (S.st.dinner.week || {})[k] || '';
  const d = draft || { name: old };
  let scrim;
  const redraw = () => { scrim.replaceChild(build(), scrim.firstChild); scrim.focus(); }; // the tapped chip is gone: keep focus in the sheet
  back = back || closeSheet;
  function build() {
    const here = { view: N.view, params: N.params };
    const openKeyboard = () => go('keyboard', {
      title: 'Dinner', text: d.name, goLabel: 'Done',
      onDone: (t) => { go(here.view, here.params); dinnerSheet(k, { name: t }, back); },
      onCancel: () => { go(here.view, here.params); dinnerSheet(k, d, back); },
    });
    const recent = (S.st.dinner.recent || []).slice();
    if (d.name && recent.indexOf(d.name) < 0) recent.unshift(d.name); // a typed name shows as the selected chip
    return h('div', { class: 'sheet' },
      h('h2', null, 'Dinner · ' + longDate(k)),
      h('div', { class: 'sbody vs', style: '--g:16px' },
        recent.length > 0 && h('div', { class: 'lab2' }, 'Recent'),
        recent.length > 0 && h('div', { class: 'wrap' }, recent.map((n) => h('button', { class: 'btn chip2' + (n === d.name ? ' sel' : ''), 'aria-pressed': String(n === d.name), type: 'button', onclick: () => { d.name = n; redraw(); } }, n))),
        h('div', { class: 'lab2' }, 'Something else'),
        h('button', { class: 'btn input', type: 'button', style: 'width:100%;' + (d.name ? '' : 'color:var(--mu)'), onclick: openKeyboard }, d.name || 'Type a dinner…')),
      h('div', { class: 'hs', style: 'margin-top:16px' },
        old && h('button', { class: 'btn act dng quiet', type: 'button', onclick: () => { setDinner(k, ''); back(); } }, ico('trash', 26, 2), 'Remove'),
        h('div', { class: 'grow' }),
        h('button', { class: 'btn act sec', type: 'button', onclick: back }, 'Cancel'),
        h('button', { class: 'btn act pri', type: 'button', onclick: () => { const n = d.name.trim(); if (n && n !== old) setDinner(k, n); back(); } }, 'Save')));
  }
  scrim = openSheet(build());
}

// Rename / delete (and due date for to-dos). `draft` carries edits across a trip to the keyboard.
export function editSheet(list, id, draft) {
  const item = findOrGone(list, id, 'edit that item');
  if (!item) return;
  id = item.id; // the real id from here on, so the keyboard round trip and Delete use it
  // base: the values the sheet opened with. Save sends only what differs from them, so a field changed elsewhere (a phone) while the
  // sheet was open, or during a trip to the keyboard (which re-reads the row), is not put back.
  const d = draft || { name: item.content, due: item.due, sectionId: item.sectionId || null, base: { name: item.content, due: item.due, sectionId: item.sectionId || null } };
  const secs = S.st.lists[list].sections || [];
  const todo = list === 'todos';
  let scrim;
  const redraw = () => { scrim.replaceChild(build(), scrim.firstChild); scrim.focus(); }; // the tapped chip is gone: keep focus in the sheet

  function build() {
    const today = keyOf(now());
    const opts = [null, today, addKey(today, 1), addKey(today, 2), addKey(today, 3)];
    if (item.due && opts.indexOf(item.due) < 0) opts.splice(1, 0, item.due);
    const back = { view: N.view, params: N.params };
    const openKeyboard = () => go('keyboard', {
      title: 'Rename', text: d.name, goLabel: 'Done',
      onDone: (t) => { go(back.view, back.params); editSheet(list, id, { ...d, name: t }); },
      onCancel: () => { go(back.view, back.params); editSheet(list, id, d); },
    });
    return h('div', { class: 'sheet' },
      h('div', { class: 'hs' }, h('h2', { class: 'grow' }, todo ? 'Edit to-do' : 'Edit item'),
        h('button', { class: 'btn round', type: 'button', 'aria-label': 'Close', style: 'border:0;background:none', onclick: closeSheet }, ico('x', 28, 2.4))),
      h('div', { class: 'sbody vs', style: '--g:16px' },
        h('div', { class: 'lab2' }, 'Name'),
        h('button', { class: 'btn input', type: 'button', style: 'width:100%', onclick: openKeyboard }, d.name),
        todo && h('div', { class: 'lab2' }, 'Due'),
        todo && h('div', { class: 'wrap' }, opts.map((o) => h('button', { class: 'btn chip2' + (o === d.due ? ' sel' : ''), 'aria-pressed': String(o === d.due), type: 'button', onclick: () => { d.due = o; redraw(); } }, o ? dueLabel(o)[0] : 'None'))),
        secs.length > 0 && h('div', { class: 'lab2' }, 'Store'),
        secs.length > 0 && h('div', { class: 'wrap' }, secs.concat([{ id: null, name: 'Other' }]).map((s) => h('button', { class: 'btn chip2' + (s.id === d.sectionId ? ' sel' : ''), 'aria-pressed': String(s.id === d.sectionId), type: 'button', onclick: () => { d.sectionId = s.id; redraw(); } }, s.name)))),
      h('div', { class: 'hs', style: 'margin-top:16px' },
        h('button', { class: 'btn act dng quiet', type: 'button', onclick: () => askSheet('Delete \u201c' + d.base.name + '\u201d?', 'From ' + (todo ? 'To do' : 'Groceries') + '.',
          [['Delete', 'dng', () => { remove(list, id); closeSheet(); }]], () => { if (!find(list, id)) closeSheet(); editSheet(list, id, d); }) }, ico('trash', 26, 2), 'Delete'), // asks first, like events; Cancel keeps the draft (gone meanwhile: a toast, no sheet)

        h('div', { class: 'grow' }),
        h('button', { class: 'btn act sec', type: 'button', onclick: closeSheet }, 'Cancel'),
        h('button', { class: 'btn act pri', type: 'button', onclick: () => {
          const name = d.name.trim();
          if (name && name !== d.base.name) rename(list, id, name);
          if (todo && d.due !== d.base.due) setDue(list, id, d.due);
          if (secs.length && d.sectionId !== d.base.sectionId) setSection(list, id, d.sectionId);
          closeSheet();
        } }, 'Save')));
  }
  scrim = openSheet(build());
}
