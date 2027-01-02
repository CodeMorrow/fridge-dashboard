import { h, keyOf, addKey, toast } from '../util.js';
import { S, now, setChecked, addItem } from '../store.js';
import { N, go } from '../nav.js';
import { ico, clock, pill, chip, box, openItems, sortedOpen, doneItems, sectionsOf, dueLabel } from './shared.js';
import { editSheet, problemsPill } from './sheets.js';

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

const SUN = '<svg width="160" height="120" viewBox="0 0 160 120"><circle cx="80" cy="64" r="36" fill="#F0B429"/><path d="M80 6v14M28 24l10 10M132 24l-10 10M14 68h16M130 68h16" stroke="#F0B429" stroke-width="6" stroke-linecap="round"/><path d="M8 104q36-22 72 0t72 0" fill="none" stroke="#2E9E6A" stroke-width="6" stroke-linecap="round"/></svg>';
const BAG = '<svg width="160" height="120" viewBox="0 0 160 120"><path d="M40 40h80l-8 76H48z" fill="#D9A766"/><path d="M62 52V30a18 18 0 0 1 36 0v22" fill="none" stroke="#8A4B25" stroke-width="6"/><circle cx="68" cy="84" r="5" fill="#141C2A"/><circle cx="92" cy="84" r="5" fill="#141C2A"/><path d="M68 96q12 10 24 0" fill="none" stroke="#141C2A" stroke-width="4" stroke-linecap="round"/></svg>';
const emptyArt = (todo) => h('div', { class: 'empty' },
  h('div', { 'aria-hidden': 'true', html: todo ? SUN : BAG }),
  h('div', { class: 'cheer' }, todo ? 'All done' : 'Fully stocked'),
  h('div', null, todo ? 'Nothing left. Go put your feet up.' : 'Add things as you run out.'));

export function list() {
  const name = N.params.list, todo = name === 'todos';
  const secs = sectionsOf(name);
  let layout = layoutOf(name);
  const filter = N.params.filter || 'all';
  const today = keyOf(now());
  let open = sortedOpen(name);
  const done = doneItems(name);
  if (todo && filter === 'today') open = open.filter((i) => i.due && i.due <= today);
  if (todo && filter === 'week') open = open.filter((i) => i.due && i.due <= addKey(today, 6));
  const total = openItems(name).length;
  // the drawing only when the list is known to be empty: an out-of-date one may not be
  const cheer = !total && !S.offline && !(S.st.stale && S.st.stale.lists);
  if (layout === 'columns' && (!secs.length || cheer)) layout = 'grouped';
  const title = todo ? 'To do' : 'Groceries';
  // which store new items go to (first store unless chosen; null = no store)
  const sec = 'sec' in N.params ? N.params.sec : secs[0] ? secs[0].id : null;
  const secName = (sid) => (secs.filter((s) => s.id === sid)[0] || { name: 'Other' }).name;
  const addTo = (sid) => go('keyboard', { list: name, title: todo ? 'Add to-do' : 'Add to Groceries', goLabel: 'Add', suggest: !todo, sectionId: sid });

  const row = (it, finished, depth, compact, noDue) => { // noDue: under an agenda heading that already says the day
    const dl = todo && !finished && !noDue ? dueLabel(it.due) : null;
    return h('div', { class: 'lrow' + (depth ? ' sub' : '') + (compact ? ' compact' : '') },
      h('button', { class: 'btn main', type: 'button', 'aria-label': (finished ? 'Uncheck ' : 'Check off ') + it.content, onclick: () => setChecked(name, it.id, !finished) },
        box(finished, true), h('span', { class: 'name' + (finished ? ' done' : '') }, it.content)),
      dl && h('span', { class: 'due' + (dl[1] ? ' soon' : '') }, dl[0]),
      h('button', { class: 'btn edit', type: 'button', 'aria-label': 'Edit ' + it.content, onclick: () => editSheet(name, it.id) }, ico('pencil', 26, 2)));
  };
  const rows = (items, compact, noDue) => nest(items).map((p) => row(p[0], false, p[1], compact, noDue));

  const groups = groupsOf(secs, open, done);
  const known = {};
  secs.forEach((s) => { known[s.id] = 1; });

  const doneRows = (items) => items.map((it) => row(it, true, 0, false));
  const doneLab = done.length ? h('div', { class: 'lab2 donelab', style: 'height:40px;display:flex;align-items:flex-end;padding-bottom:8px' }, 'Checked today') : null;
  // "Checked today" sits under the open items behind one row that opens it in place (grouped and agenda; columns show theirs in each column):
  // a bare heading at the bottom of the list was cut off by the card's edge. A tap scrolls to them; they stay open while you stay on the list.
  const doneBlock = !done.length ? null : N.params.showDone ? [doneLab, doneRows(done)]
    : h('button', { class: 'btn showdone', type: 'button', onclick: () => { N.params.showDone = true; N.render(); const sc = document.querySelector('.js-scroll'), lab = document.querySelector('.donelab'); if (sc && lab) sc.scrollTop = lab.offsetTop - sc.offsetTop; } }, 'Show ' + done.length + (todo ? ' done today' : ' checked today') + ' ›');
  let main;
  if (layout === 'columns') {
    main = h('div', { class: 'cols' }, groups.map((g) => {
      const mine = done.filter((d) => (d.sectionId || null) === g.id || (g.id === null && !known[d.sectionId]));
      return h('div', { class: 'card col' },
        h('div', { class: 'colhead' }, h('span', { class: 'lab store' }, g.title), h('span', { class: 'mu', style: 'margin-left:8px;font-size:18px' }, g.items.length || ''), h('div', { class: 'grow' }),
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
      blocks = buckets.filter((b) => b[1].length).map((b) => ({ title: b[0], items: b[1], noDue: b[0] === 'Today' || b[0] === 'Tomorrow' }));
    } else blocks = groups.filter((g) => g.items.length || g.title === null || secs.some((s) => s.id === g.id));
    const empty = total ? 'Nothing here' : 'All done';
    main = h('div', { class: 'hs', style: '--g:16px;align-items:stretch;flex:1 1 0;min-height:0' },
      h('div', { class: 'card grow', style: 'padding:4px 8px 12px 20px;display:flex;flex-direction:column;overflow:hidden' },
        h('div', { class: 'scroll js-scroll' },
          cheer ? emptyArt(todo) : blocks.map((g) => [
            g.title !== null && h('div', { class: 'ghead' }, h('span', { class: 'lab store' }, g.title), h('span', { class: 'mu', style: 'margin-left:8px;font-size:18px' }, g.items.length || ''), h('div', { class: 'grow' }),
              g.add && h('button', { class: 'btn edit', type: 'button', 'aria-label': 'Add to ' + g.title, onclick: () => addTo(g.id) }, ico('plus', 26, 2.4))),
            g.items.length ? rows(g.items, false, g.noDue) : secs.length > 0 && h('div', { class: 'sub-note' }, 'Nothing needed'), // a list with no stores says only "All done"
          ]),
          !cheer && !open.length && !secs.length && h('div', { class: 'empty' }, empty),
          doneBlock)),
      panel());
  }

  function panel() {
    const quick = (S.profile.quickAdd || []).map((q) => h('button', { class: 'btn chip2', type: 'button', onclick: () => {
      if (openItems(name).some((i) => i.content.toLowerCase() === q.toLowerCase() && (i.sectionId || null) === sec)) return toast(q + ' is already on the list');
      addItem(name, q, sec);
      toast('Added ' + q + (secs.length ? ' to ' + secName(sec) : ''));
    } }, q));
    const filters = FILTERS.map((f) => chip(f[0] === filter, f[1], () => go('list', { list: name, filter: f[0], sec, showDone: N.params.showDone })));
    const stores = secs.concat([{ id: null, name: 'Other' }]).map((s) => chip(s.id === sec, s.name, () => go('list', { list: name, filter, sec: s.id, showDone: N.params.showDone })));
    return h('div', { class: 'card none vs', style: 'width:340px;padding:20px;--g:16px;overflow:hidden' },
      secs.length > 0 && h('div', { class: 'lab' }, 'Add to'),
      secs.length > 0 && h('div', { class: 'wrap' }, stores),
      h('div', { class: 'lab' }, todo ? 'Show' : 'Quick add'),
      h('div', { class: 'wrap' }, todo ? filters : quick),
      h('div', { class: 'grow' }),
      h('div', { class: 'mu', style: 'font-size:18px;line-height:1.35' }, 'Tap an item to check it off. Tap the pencil to rename or delete.'),
      h('button', { class: 'btn addbtn', type: 'button', onclick: () => addTo(sec) }, ico('plus', 28, 2.6), todo ? 'Add to-do' : 'Add item'));
  }

  return h('div', { class: 'screen' },
    h('div', { class: 'hdr' },
      pill('left', 'Back', () => go('home')),
      h('h1', { style: 'margin:0 12px 0 16px' }, title),
      h('span', { class: 'mu', style: 'font-size:20px' }, total + (todo ? ' open' : ' left') + (!done.length ? '' : ' · ' + done.length + (todo ? ' done today' : ' checked today'))),
      h('div', { class: 'grow hs', style: 'overflow:hidden;justify-content:flex-end;margin-left:16px' }, problemsPill()), // as on home: a long note ends in "…" here, so the clock keeps its place
      layout === 'columns' && pill('plus', todo ? 'Add to-do' : 'Add item', () => addTo(sec)),
      clock()),
    main);
}
