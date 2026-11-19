import { h, keyOf, addKey, toast } from '../util.js';
import { S, now, setChecked, addItem } from '../store.js';
import { N, go } from '../nav.js';
import { ico, clock, pill, box, openItems, doneItems, dueLabel } from './shared.js';
import { editSheet } from './sheets.js';

const FILTERS = [['all', 'All'], ['today', 'Today'], ['week', 'This week']];

export function list() {
  const name = N.params.list, todo = name === 'todos';
  const filter = N.params.filter || 'all';
  const today = keyOf(now());
  let open = openItems(name);
  const done = doneItems(name);
  if (todo) {
    open = open.slice().sort((a, b) => (a.due || '9') < (b.due || '9') ? -1 : (a.due || '9') > (b.due || '9') ? 1 : 0);
    if (filter === 'today') open = open.filter((i) => i.due && i.due <= today);
    if (filter === 'week') open = open.filter((i) => i.due && i.due <= addKey(today, 6));
  }
  const total = openItems(name).length;

  const row = (it, finished) => {
    const dl = todo && !finished ? dueLabel(it.due) : null;
    return h('div', { class: 'lrow' },
      h('button', { class: 'btn main', type: 'button', 'aria-label': (finished ? 'Uncheck ' : 'Check off ') + it.content, onclick: () => setChecked(name, it.id, !finished) },
        box(finished, true), h('span', { class: 'name' + (finished ? ' done' : '') }, it.content)),
      dl && h('span', { class: 'due' + (dl[1] ? ' soon' : '') }, dl[0]),
      h('button', { class: 'btn edit', type: 'button', 'aria-label': 'Edit ' + it.content, onclick: () => editSheet(name, it.id) }, ico('pencil', 26, 2)));
  };

  const quick = (S.profile.quickAdd || []).map((q) => h('button', { class: 'btn chip2', type: 'button', onclick: () => {
    if (openItems(name).some((i) => i.content.toLowerCase() === q.toLowerCase())) return toast(q + ' is already on the list');
    addItem(name, q);
    toast('Added ' + q);
  } }, q));
  const filters = FILTERS.map((f) => h('button', { class: 'btn chip2' + (f[0] === filter ? ' sel' : ''), type: 'button', onclick: () => go('list', { list: name, filter: f[0] }) }, f[1]));

  return h('div', { class: 'screen' },
    h('div', { class: 'hdr' },
      pill('left', 'Back', () => go('home')),
      h('h1', { style: 'margin:0 12px 0 14px' }, todo ? 'To do' : 'Groceries'),
      h('span', { class: 'mu', style: 'font-size:20px' }, total + (todo ? ' open' : ' left') + ' · ' + done.length + (todo ? ' done today' : ' checked today')),
      h('div', { class: 'grow' }),
      clock()),
    h('div', { class: 'hs', style: '--g:14px;align-items:stretch;flex:1 1 0;min-height:0' },
      h('div', { class: 'card grow', style: 'padding:8px 20px 12px;overflow:hidden' },
        open.length ? open.map((it) => row(it, false)) : h('div', { class: 'empty' }, total ? 'Nothing here' : 'All done'),
        done.length > 0 && h('div', { class: 'lab2', style: 'height:40px;display:flex;align-items:flex-end;padding-bottom:6px' }, 'Checked today'),
        done.map((it) => row(it, true))),
      h('div', { class: 'card none vs', style: 'width:340px;padding:20px;--g:14px' },
        h('div', { class: 'lab' }, todo ? 'Show' : 'Quick add'),
        h('div', { class: 'wrap' }, todo ? filters : quick),
        h('div', { class: 'grow' }),
        h('div', { class: 'mu', style: 'font-size:16px;line-height:1.35' }, 'Tap an item to check it off. Tap the pencil to rename or delete.'),
        h('button', { class: 'btn add', type: 'button', onclick: () => go('keyboard', { list: name, title: 'Add to ' + (todo ? 'To do' : 'Groceries'), goLabel: 'Add', suggest: !todo }) }, ico('plus', 28, 2.6), todo ? 'Add to-do' : 'Add item'))));
}
