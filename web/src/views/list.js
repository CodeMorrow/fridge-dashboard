import { h, keyOf, addKey, toast } from '../util.js';
import { S, now, setChecked, addItem } from '../store.js';
import { N, go } from '../nav.js';
import { ico, clock, pill, box, openItems, sortedOpen, doneItems, sectionsOf, dueLabel, staleNote } from './shared.js';
import { editSheet } from './sheets.js';

const FILTERS = [['all', 'All'], ['today', 'Today'], ['week', 'This week']];

// How a list is laid out. "auto" follows the Todoist project's own layout: list -> grouped, board -> columns, calendar -> by date.
// Override per list in the display profile: listLayout: { groceries: 'columns' } (grouped | columns | agenda).
export function layoutOf(name) {
  const cfg = (S.profile.listLayout || {})[name] || 'auto';
  if (cfg !== 'auto') return cfg;
  const vs = S.st.lists[name].viewStyle;
  return vs === 'board' ? 'columns' : vs === 'calendar' ? 'agenda' : 'grouped';
}

// sub-tasks sit right under their parent; deeper levels are shown at the same indent. A parent loop (a task that is its own ancestor; Todoist does not produce one) is still not shown. A sub-task whose parent isn't in the group is a normal row.
export function nest(items) {
  const ids = Object.create(null), kids = Object.create(null);
  items.forEach((i) => { ids[i.id] = 1; });
  items.forEach((i) => { if (i.parentId && ids[i.parentId]) (kids[i.parentId] = kids[i.parentId] || []).push(i); });
  const out = [];
  const walk = (i, d) => { out.push([i, d]); (kids[i.id] || []).forEach((k) => walk(k, 1)); };
  items.forEach((i) => { if (!(i.parentId && ids[i.parentId])) walk(i, 0); });
  return out;
}

// groups for the grouped / columns layouts: one per store, then "Other" for anything without one. A checked item with no store
// also needs "Other", or the columns layout (which draws checked items inside their group) would show it nowhere.
export function groupsOf(secs, open, done) {
  const known = {};
  secs.forEach((s) => { known[s.id] = 1; });
  const isLoose = (i) => !i.sectionId || !known[i.sectionId];
  const groups = secs.map((s) => ({ id: s.id, title: s.name, items: open.filter((i) => i.sectionId === s.id), add: true }));
  const loose = open.filter(isLoose);
  if (!secs.length) groups.push({ id: null, title: null, items: loose });
  else if (loose.length || done.some(isLoose)) groups.push({ id: null, title: 'Other', items: loose, add: true });
  return groups;
}

export function list() {
  const name = N.params.list, todo = name === 'todos';
  const secs = sectionsOf(name);
  let layout = layoutOf(name);
  if (layout === 'columns' && !secs.length) layout = 'grouped';
  const filter = N.params.filter || 'all';
  const today = keyOf(now());
  let open = sortedOpen(name);
  const done = doneItems(name);
  if (todo && filter === 'today') open = open.filter((i) => i.due && i.due <= today);
  if (todo && filter === 'week') open = open.filter((i) => i.due && i.due <= addKey(today, 6));
  const total = openItems(name).length;
  const title = todo ? 'To do' : 'Groceries';
  // which store new items go to (first store unless chosen; null = no store)
  const sec = 'sec' in N.params ? N.params.sec : secs[0] ? secs[0].id : null;
  const secName = (sid) => (secs.filter((s) => s.id === sid)[0] || { name: 'Other' }).name;
  const addTo = (sid) => go('keyboard', { list: name, title: 'Add to ' + title, goLabel: 'Add', suggest: !todo, sectionId: sid });

  const row = (it, finished, depth, compact) => {
    const dl = todo && !finished ? dueLabel(it.due) : null;
    return h('div', { class: 'lrow' + (depth ? ' sub' : '') + (compact ? ' compact' : '') },
      h('button', { class: 'btn main', type: 'button', 'aria-label': (finished ? 'Uncheck ' : 'Check off ') + it.content, onclick: () => setChecked(name, it.id, !finished) },
        box(finished, true), h('span', { class: 'name' + (finished ? ' done' : '') }, it.content)),
      dl && h('span', { class: 'due' + (dl[1] ? ' soon' : '') }, dl[0]),
      h('button', { class: 'btn edit', type: 'button', 'aria-label': 'Edit ' + it.content, onclick: () => editSheet(name, it.id) }, ico('pencil', 26, 2)));
  };
  const rows = (items, compact) => nest(items).map((p) => row(p[0], false, p[1], compact));

  const groups = groupsOf(secs, open, done);
  const known = {};
  secs.forEach((s) => { known[s.id] = 1; });

  const doneRows = (items) => items.map((it) => row(it, true, 0, false));
  const doneLab = done.length ? h('div', { class: 'lab2', style: 'height:40px;display:flex;align-items:flex-end;padding-bottom:6px' }, 'Checked today') : null;
  const doneBlock = done.length ? [doneLab, doneRows(done)] : null;

  // "Checked today" sits under the open items: while it is out of view, a pill at the bottom of the list says so and scrolls there (grouped and agenda; columns show theirs in each column)
  const cue = done.length ? h('button', { class: 'btn pillb donecue', type: 'button', style: 'display:none', 'aria-label': 'Show ' + done.length + ' checked today', onclick: (e) => { const sc = e.currentTarget.parentNode.querySelector('.js-scroll'); sc.scrollTop = doneLab.offsetTop - sc.offsetTop; } },
    done.length + ' checked today ↓') : null; // the heading it scrolls to says "Checked today" on both lists
  const cueFor = (sc) => { const r = doneLab && doneLab.nextSibling; if (cue && r) cue.style.display = r.offsetTop - sc.offsetTop + r.offsetHeight > sc.scrollTop + sc.clientHeight ? '' : 'none'; }; // until the first checked row is in view
  if (cue) requestAnimationFrame(() => { const sc = cue.parentNode && cue.parentNode.querySelector('.js-scroll'); if (sc) cueFor(sc); }); // once it is on screen and its scroll restored
  let main;
  if (layout === 'columns') {
    main = h('div', { class: 'cols' }, groups.map((g) => {
      const mine = done.filter((d) => (d.sectionId || null) === g.id || (g.id === null && !known[d.sectionId]));
      return h('div', { class: 'card col' },
        h('div', { class: 'colhead' }, h('span', { class: 'lab store' }, g.title), h('span', { class: 'mu', style: 'margin-left:10px;font-size:16px' }, g.items.length || ''), h('div', { class: 'grow' }),
          h('button', { class: 'btn edit', type: 'button', 'aria-label': 'Add to ' + g.title, onclick: () => addTo(g.id) }, ico('plus', 26, 2.4))),
        h('div', { class: 'scroll js-scroll' },
          g.items.length ? rows(g.items, true) : h('div', { class: 'sub-note' }, 'Nothing needed'),
          mine.length > 0 && h('div', { class: 'lab2', style: 'height:36px;display:flex;align-items:flex-end;padding-bottom:4px' }, 'Checked today'),
          mine.map((it) => row(it, true, 0, true))));
    }));
  } else {
    let blocks;
    if (layout === 'agenda') {
      const rest = open.slice();
      const take = (pred) => { const got = rest.filter(pred); got.forEach((g) => rest.splice(rest.indexOf(g), 1)); return got; };
      const buckets = [['Overdue', take((i) => i.due && i.due < today)], ['Today', take((i) => i.due === today)], ['Tomorrow', take((i) => i.due === addKey(today, 1))],
        ['This week', take((i) => i.due && i.due <= addKey(today, 6))], ['Later', take((i) => i.due)], ['No date', rest]];
      blocks = buckets.filter((b) => b[1].length).map((b) => ({ title: b[0], items: b[1] }));
    } else blocks = groups.filter((g) => g.items.length || g.title === null || secs.some((s) => s.id === g.id));
    const empty = total ? 'Nothing here' : 'All done';
    main = h('div', { class: 'hs', style: '--g:14px;align-items:stretch;flex:1 1 0;min-height:0' },
      h('div', { class: 'card grow', style: 'padding:4px 8px 12px 20px;display:flex;flex-direction:column;overflow:hidden;position:relative' },
        h('div', { class: 'scroll js-scroll', onscroll: (e) => cueFor(e.target) },
          blocks.map((g) => [
            g.title !== null && h('div', { class: 'ghead' }, h('span', { class: 'lab store' }, g.title), h('span', { class: 'mu', style: 'margin-left:10px;font-size:16px' }, g.items.length || ''), h('div', { class: 'grow' }),
              g.add && h('button', { class: 'btn edit', type: 'button', 'aria-label': 'Add to ' + g.title, onclick: () => addTo(g.id) }, ico('plus', 26, 2.4))),
            g.items.length ? rows(g.items, false) : h('div', { class: 'sub-note' }, 'Nothing needed'),
          ]),
          !open.length && !secs.length && h('div', { class: 'empty' }, empty),
          doneBlock),
        cue),
      panel());
  }

  function panel() {
    const quick = (S.profile.quickAdd || []).map((q) => h('button', { class: 'btn chip2', type: 'button', onclick: () => {
      if (openItems(name).some((i) => i.content.toLowerCase() === q.toLowerCase() && (i.sectionId || null) === sec)) return toast(q + ' is already on the list');
      addItem(name, q, sec);
      toast('Added ' + q + (secs.length ? ' to ' + secName(sec) : ''));
    } }, q));
    const filters = FILTERS.map((f) => h('button', { class: 'btn chip2' + (f[0] === filter ? ' sel' : ''), type: 'button', onclick: () => go('list', { list: name, filter: f[0], sec }) }, f[1]));
    const stores = secs.concat([{ id: null, name: 'Other' }]).map((s) => h('button', { class: 'btn chip2' + (s.id === sec ? ' sel' : ''), type: 'button', onclick: () => go('list', { list: name, filter, sec: s.id }) }, s.name));
    return h('div', { class: 'card none vs', style: 'width:340px;padding:20px;--g:14px;overflow:hidden' },
      secs.length > 0 && h('div', { class: 'lab' }, 'Add to'),
      secs.length > 0 && h('div', { class: 'wrap' }, stores),
      h('div', { class: 'lab' }, todo ? 'Show' : 'Quick add'),
      h('div', { class: 'wrap' }, todo ? filters : quick),
      h('div', { class: 'grow' }),
      h('div', { class: 'mu', style: 'font-size:16px;line-height:1.35' }, 'Tap an item to check it off. Tap the pencil to rename or delete.'),
      h('button', { class: 'btn addbtn', type: 'button', onclick: () => addTo(sec) }, ico('plus', 28, 2.6), todo ? 'Add to-do' : 'Add item'));
  }

  return h('div', { class: 'screen' },
    h('div', { class: 'hdr' },
      pill('left', 'Back', () => go('home')),
      h('h1', { style: 'margin:0 12px 0 14px' }, title),
      h('span', { class: 'mu', style: 'font-size:20px' }, total + (todo ? ' open' : ' left') + ' · ' + done.length + (todo ? ' done today' : ' checked today')),
      h('div', { class: 'grow' }),
      staleNote(),
      layout === 'columns' && pill('plus', todo ? 'Add to-do' : 'Add item', () => addTo(sec)),
      clock()),
    main);
}
