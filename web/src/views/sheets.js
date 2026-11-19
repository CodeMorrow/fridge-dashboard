import { h, fmtTime, evStartKey, evEndKey, evTime, longDate, monthDay, keyOf, addKey, eventsOn } from '../util.js';
import { S, now, rename, setDue, setSection, remove } from '../store.js';
import { N, go, openSheet, closeSheet } from '../nav.js';
import { ico, dueLabel } from './shared.js';

const closeBtn = () => h('button', { class: 'btn act pri', type: 'button', style: 'width:100%', onclick: closeSheet }, 'Close');
const kv = (k, v) => v && h('div', { class: 'kv' }, h('b', null, k), v);

export function eventSheet(e) {
  const s = evStartKey(e), en = evEndKey(e);
  const when = longDate(s) + (en !== s ? ' to ' + monthDay(en) : '') + (e.allDay ? ' · All day' : ' · ' + fmtTime(new Date(e.start)) + ' to ' + fmtTime(new Date(e.end)));
  openSheet(h('div', { class: 'sheet' }, h('h2', null, e.title),
    h('div', { class: 'sbody vs', style: '--g:14px' }, kv('When', when), kv('Where', e.location), kv('Calendar', e.calendarName), kv('Notes', e.notes)), // scrolls if the notes are long; Close stays put
    closeBtn()));
}

export function daySheet(k, events) {
  const evs = eventsOn(events, k);
  openSheet(h('div', { class: 'sheet' },
    h('h2', null, longDate(k)),
    h('div', { class: 'agenda sbody' }, evs.length
      ? evs.map((e) => h('button', { class: 'btn nrow', type: 'button', style: 'width:100%', onclick: () => eventSheet(e) }, h('span', { class: 't' }, evTime(e)), h('span', { class: 'n' }, e.title)))
      : h('div', { class: 'empty' }, 'Nothing scheduled')),
    closeBtn()));
}

// Rename / delete (and due date for to-dos). `draft` carries edits across a trip to the keyboard.
export function editSheet(list, id, draft) {
  const item = S.st.lists[list].items.filter((i) => i.id === id)[0];
  if (!item) return;
  const d = draft || { name: item.content, due: item.due, sectionId: item.sectionId || null, arm: false };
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
      onDone: (t) => { go(back.view, back.params); editSheet(list, id, { name: t, due: d.due, sectionId: d.sectionId, arm: false }); },
      onCancel: () => { d.arm = false; go(back.view, back.params); editSheet(list, id, d); }, // the old sheet's disarm timer can't reach the new one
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
        h('button', { class: 'btn act dng' + (d.arm ? ' arm' : ''), type: 'button', onclick: () => {
          // Two deliberate taps: the first arms it (and disarms itself after 3 s, so a stray tap hours later can't finish the job);
          // a second tap within 0.4 s of the first is treated as a double-tap by accident and ignored.
          if (!d.arm) {
            d.arm = true; d.armedAt = Date.now(); redraw();
            setTimeout(() => { if (d.arm && N.sheetEl === scrim) { d.arm = false; redraw(); } }, 3000);
          } else if (Date.now() - d.armedAt > 400) { remove(list, id); closeSheet(); }
        } }, ico('trash', 26, 2), d.arm ? 'Tap again to delete' : 'Delete'),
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
