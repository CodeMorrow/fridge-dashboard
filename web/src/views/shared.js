import { h, fmtTime, keyOf, addKey, DAYS, dow, monthDay } from '../util.js';
import { ic } from '../icons.js';
import { S, now } from '../store.js';

export const ico = (n, s, w) => h('span', { class: 'ico', html: ic(n, s, w) });
export const clock = () => h('div', { class: 'clock js-clock' }, h('span', { class: 'js-t' }), h('small', { class: 'js-ap' }));
export const pill = (icon, label, fn) => h('button', { class: 'btn pill', type: 'button', onclick: fn }, icon && ico(icon, 24, 2.4), label);
export const roundBtn = (icon, label, fn) => h('button', { class: 'btn round', type: 'button', 'aria-label': label, onclick: fn }, ico(icon, 24, 2.4));
export const box = (done, big) => h('span', { class: 'cb' + (big ? ' big' : '') + (done ? ' on' : '') }, done && ico('check', big ? 26 : 20, 3.2));

export const openItems = (list) => S.st.lists[list].items.filter((i) => !i.checked);
// to-dos: soonest due first (no date last), otherwise Todoist's own order
export const sortedOpen = (list) => {
  const o = openItems(list);
  if (list !== 'todos') return o;
  return o.map((it, i) => ({ it, i })).sort((a, b) => ((a.it.due || '9') < (b.it.due || '9') ? -1 : (a.it.due || '9') > (b.it.due || '9') ? 1 : a.i - b.i)).map((x) => x.it);
};
export const doneItems = (list) => S.st.lists[list].items.filter((i) => i.checked);

export function staleNote() {
  const st = S.st;
  const bad = S.offline || st.stale.weather || st.stale.calendar || st.stale.lists;
  return bad ? h('span', { class: 'stale' }, (S.offline ? 'Offline' : 'Out of date') + ' · updated ' + fmtTime(new Date(st.updatedAt))) : null;
}

// due date chip for a to-do: [label, highlight?]
export function dueLabel(due) {
  const today = keyOf(now());
  if (!due) return null;
  if (due < today) return ['Overdue', true];
  if (due === today) return ['Today', true];
  if (due === addKey(today, 1)) return ['Tomorrow', false];
  return [due <= addKey(today, 6) ? DAYS[dow(due)] : monthDay(due), false];
}
