import { h, fmtTime, evStartKey, evEndKey, evTime, longDate, monthDay, keyOf, addKey, eventsOn } from '../util.js';
import { S, now, rename, setDue, setSection, remove, findOrGone, setDinner } from '../store.js';
import { N, go, openSheet, closeSheet } from '../nav.js';
import { ico, dueLabel } from './shared.js';
import { games, isGame, gameTag, gameStyle, gameLogo, teamTint } from '../theme.js';

const closeBtn = () => h('button', { class: 'btn act pri', type: 'button', style: 'width:100%', onclick: closeSheet }, 'Close');
const kv = (k, v) => v && h('div', { class: 'kv' }, h('b', null, k), v);

export function eventSheet(e) {
  const s = evStartKey(e), en = evEndKey(e);
  const when = longDate(s) + (en !== s ? ' to ' + monthDay(en) : '') + (e.allDay ? ' · All day' : ' · ' + fmtTime(new Date(e.start)) + ' to ' + fmtTime(new Date(e.end)));
  openSheet(h('div', { class: 'sheet' }, h('h2', null, e.title),
    h('div', { class: 'sbody vs', style: '--g:14px' }, kv('When', when), kv('Where', e.location), kv(e.calendars ? 'Calendars' : 'Calendar', (e.calendars || [e.calendarName]).join(', ')), kv('Notes', e.notes)), // scrolls if the notes are long; Close stays put
    closeBtn()));
}

export function daySheet(k, events) {
  const evs = eventsOn(events, k), dn = (S.st.dinner.week || {})[k];
  // a game day shows its logos after the date and a tag on the game's row, colored as on the week card (holiday tint for today on a holiday)
  const g = games(events)[k] || [], tint = teamTint(g, k === keyOf(now()));
  const tag = (e) => isGame(e) && evStartKey(e) === k && g.indexOf(e.team) >= 0 && h('span', { class: 'gtag' + (tint ? '' : ' th'), style: tint ? gameStyle([e.team]) : null }, gameTag(e.team));
  openSheet(h('div', { class: 'sheet' },
    h('h2', g.length ? { class: 'hs', style: '--g:16px' } : null, g.length ? [h('span', null, longDate(k))].concat(g.map((id) => gameLogo(id, 'hl'))) : longDate(k)),
    h('div', { class: 'drow' + (dn ? ' set' : '') }, h('span', { class: 'lab' }, 'Dinner'),
      dn ? h('span', { class: 'v' }, dn) : h('span', { class: 'mu' }, 'Nothing planned'),
      h('button', { class: 'btn pillb', type: 'button', onclick: () => dinnerSheet(k, events) }, dn ? 'Change' : '+ Add dinner')),
    h('div', { class: 'agenda sbody' }, evs.length
      ? evs.map((e) => h('button', { class: 'btn nrow', type: 'button', style: 'width:100%', onclick: () => eventSheet(e) }, h('span', { class: 't' }, evTime(e)), tag(e), h('span', { class: 'n' }, e.title)))
      : h('div', { class: 'empty' }, 'Nothing scheduled')),
    closeBtn()));
}

// Pick or type a dinner for a day. Save, Cancel and Remove all return to where it was opened from: `back` (the day sheet unless given).
// `draft` carries the choice across a trip to the keyboard, and `back` goes along with it.
export function dinnerSheet(k, events, draft, back) {
  const old = (S.st.dinner.week || {})[k] || '';
  const d = draft || { name: old };
  let scrim;
  const redraw = () => scrim.replaceChild(build(), scrim.firstChild);
  back = back || (() => daySheet(k, events));
  function build() {
    const here = { view: N.view, params: N.params };
    const openKeyboard = () => go('keyboard', {
      title: 'Dinner', text: d.name, goLabel: 'Done',
      onDone: (t) => { go(here.view, here.params); dinnerSheet(k, events, { name: t }, back); },
      onCancel: () => { go(here.view, here.params); dinnerSheet(k, events, d, back); },
    });
    const recent = (S.st.dinner.recent || []).slice();
    if (d.name && recent.indexOf(d.name) < 0) recent.unshift(d.name); // a typed name shows as the selected chip
    return h('div', { class: 'sheet' },
      h('h2', null, 'Dinner · ' + longDate(k)),
      h('div', { class: 'sbody vs', style: '--g:14px' },
        recent.length > 0 && h('div', { class: 'lab2' }, 'Recent'),
        recent.length > 0 && h('div', { class: 'wrap' }, recent.map((n) => h('button', { class: 'btn chip2' + (n === d.name ? ' sel' : ''), type: 'button', onclick: () => { d.name = n; redraw(); } }, n))),
        h('div', { class: 'lab2' }, 'Something else'),
        h('button', { class: 'btn input', type: 'button', style: 'width:100%;' + (d.name ? '' : 'color:var(--mu)'), onclick: openKeyboard }, d.name || 'Type a dinner…')),
      h('div', { class: 'hs', style: 'margin-top:18px' },
        old && h('button', { class: 'btn act dng', type: 'button', onclick: () => { setDinner(k, ''); back(); } }, ico('trash', 26, 2), 'Remove'),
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
  const d = draft || { name: item.content, due: item.due, sectionId: item.sectionId || null };
  const secs = S.st.lists[list].sections || [];
  const todo = list === 'todos';
  let scrim;
  const redraw = () => scrim.replaceChild(build(), scrim.firstChild);

  function build() {
    const today = keyOf(now());
    const opts = [null, today, addKey(today, 1), addKey(today, 2), addKey(today, 3)];
    if (item.due && opts.indexOf(item.due) < 0) opts.splice(1, 0, item.due);
    const back = { view: N.view, params: N.params };
    const openKeyboard = () => go('keyboard', {
      title: 'Rename', text: d.name, goLabel: 'Done',
      onDone: (t) => { go(back.view, back.params); editSheet(list, id, { name: t, due: d.due, sectionId: d.sectionId }); },
      onCancel: () => { go(back.view, back.params); editSheet(list, id, d); },
    });
    return h('div', { class: 'sheet' },
      h('div', { class: 'hs' }, h('h2', { class: 'grow' }, todo ? 'Edit to-do' : 'Edit item'),
        h('button', { class: 'btn round', type: 'button', 'aria-label': 'Close', style: 'border:0;background:none', onclick: closeSheet }, ico('x', 28, 2.4))),
      h('div', { class: 'sbody vs', style: '--g:14px' },
        h('div', { class: 'lab2' }, 'Name'),
        h('button', { class: 'btn input', type: 'button', style: 'width:100%', onclick: openKeyboard }, d.name),
        todo && h('div', { class: 'lab2' }, 'Due'),
        todo && h('div', { class: 'wrap' }, opts.map((o) => h('button', { class: 'btn chip2' + (o === d.due ? ' sel' : ''), type: 'button', onclick: () => { d.due = o; redraw(); } }, o ? dueLabel(o)[0] : 'None'))),
        secs.length > 0 && h('div', { class: 'lab2' }, 'Store'),
        secs.length > 0 && h('div', { class: 'wrap' }, secs.concat([{ id: null, name: 'Other' }]).map((s) => h('button', { class: 'btn chip2' + (s.id === d.sectionId ? ' sel' : ''), type: 'button', onclick: () => { d.sectionId = s.id; redraw(); } }, s.name)))),
      h('div', { class: 'hs', style: 'margin-top:18px' },
        h('button', { class: 'btn act dng', type: 'button', onclick: () => { remove(list, id); closeSheet(); } }, ico('trash', 26, 2), 'Delete'), // no confirm: the Undo toast catches a mis-tap

        h('div', { class: 'grow' }),
        h('button', { class: 'btn act sec', type: 'button', onclick: closeSheet }, 'Cancel'),
        h('button', { class: 'btn act pri', type: 'button', onclick: () => {
          const name = d.name.trim();
          if (name && name !== item.content) rename(list, id, name);
          if (todo && d.due !== item.due) setDue(list, id, d.due);
          if (secs.length && d.sectionId !== (item.sectionId || null)) setSection(list, id, d.sectionId);
          closeSheet();
        } }, 'Save')));
  }
  scrim = openSheet(build());
}
