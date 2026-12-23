import { h, toast, keyOf, addKey } from '../util.js';
import { S, now, addItem } from '../store.js';
import { N, go, closeSheet } from '../nav.js';
import { ico, clock, pill, chip, openItems, dueLabel } from './shared.js';
import { pickDaySheet, pickDayBtn } from './sheets.js';

const LETTERS = ['qwertyuiop', "asdfghjkl'", 'zxcvbnm']; // ' after L as on a phone, so "Mom's" needs no layer switch
const SYMBOLS = ['1234567890', '-/:;()$&@"', ".,?!'"];

// Built-in on-screen keyboard: the Android keyboard may not appear on the frame (verified in Phase 5).
// params: { title, text, goLabel, suggest, list, sectionId, due, onDone(text), onCancel() }; due: a new to-do's date
export function keyboard() {
  const P = N.params;
  const text = P.text || '';
  const shift = P.shift === undefined ? text.length === 0 : P.shift;
  const sym = !!P.sym;
  const set = (t, extra) => { P.text = t; P.shift = undefined; if (extra) for (const k in extra) P[k] = extra[k]; N.render(); };
  const type = (c) => set(text.length >= 60 ? text : text + c);

  const secs = P.onDone ? [] : S.st.lists[P.list].sections || []; // choose the store when adding (not when renaming)
  const sid = 'sectionId' in P ? P.sectionId : secs[0] ? secs[0].id : null; // opened without a store (demo link): first store
  const storeName = (secs.filter((s) => s.id === sid)[0] || { name: 'Other' }).name;
  const back = () => go('list', { list: P.list, sec: sid });
  const cancel = () => (P.onCancel ? P.onCancel() : back());
  const submit = () => {
    const t = text.trim();
    if (!t) return;
    if (P.onDone) return P.onDone(t);
    addItem(P.list, t, sid, P.list === 'todos' ? P.due : null);
    toast('Added ' + t + (secs.length ? ' to ' + storeName : ''));
    back();
  };

  const key = (c) => h('button', { class: 'btn key', type: 'button', onclick: () => type(sym ? c : shift ? c.toUpperCase() : c) }, sym ? c : shift ? c.toUpperCase() : c);
  const rows = (sym ? SYMBOLS : LETTERS);
  const mk = (r, pad) => h('div', { class: 'krow', style: pad ? 'padding:0 ' + pad + 'px' : null }, r.split('').map(key));

  const dueRow = P.list === 'todos' && !P.onDone && (() => { // adding a to-do (not renaming): its due date, as on the edit sheet
    const today = keyOf(now()), opts = [null, today, addKey(today, 1), addKey(today, 2), addKey(today, 3)], due = P.due || null;
    if (due && opts.indexOf(due) < 0) opts.push(due);
    return h('div', { class: 'hs none' }, h('span', { class: 'lab2', style: 'margin-right:8px' }, 'Due'),
      opts.map((o) => chip(o === due, o ? dueLabel(o)[0] : 'None', () => { P.due = o; N.render(); })),
      pickDayBtn(() => pickDaySheet(due, (k) => { closeSheet(); P.due = k; N.render(); }, closeSheet)));
  })();

  let sug = [];
  if (P.suggest) {
    const openNames = openItems(P.list).map((i) => i.content.toLowerCase());
    const seen = {};
    (S.profile.quickAdd || []).concat(S.st.lists[P.list].items.map((i) => i.content)).forEach((n) => {
      const l = n.toLowerCase();
      if (seen[l] || openNames.indexOf(l) >= 0 || (text && l.indexOf(text.toLowerCase()) !== 0) || l === text.toLowerCase()) return;
      seen[l] = 1;
      sug.push(n);
    });
    sug = sug.slice(0, 4);
  }

  return h('div', { class: 'screen' },
    h('div', { class: 'hdr' },
      pill('x', 'Cancel', cancel),
      h('h1', { style: 'margin:0 12px 0 16px' }, P.title || 'Type'),
      h('div', { class: 'grow' }),
      clock()),
    h('div', { class: 'field hs', style: '--g:0' },
      h('span', { class: 'txt' }, text), h('span', { class: 'caret' }), h('div', { class: 'grow' }),
      h('button', { class: 'btn', type: 'button', 'aria-label': 'Clear', style: 'width:56px;height:56px;display:flex;align-items:center;justify-content:center;color:var(--mu)', onclick: () => set('') }, ico('x', 26, 2.2))),
    secs.length > 0 && h('div', { class: 'hs none' },
      h('span', { class: 'lab2', style: 'margin-right:8px' }, 'Store'),
      secs.concat([{ id: null, name: 'Other' }]).map((s) => chip(s.id === sid, s.name, () => { P.sectionId = s.id; N.render(); }))),
    dueRow,
    sug.length > 0 && h('div', { class: 'hs none' },
      h('span', { class: 'lab2', style: 'margin-right:8px' }, 'Suggestions'),
      sug.map((n) => h('button', { class: 'btn chip2 sug', type: 'button', onclick: () => set(n, { shift: false }) }, n))),
    h('div', { class: 'grow' }),
    h('div', { class: 'kbd none' },
      mk(rows[0]),
      mk(rows[1], sym ? 0 : 30),
      h('div', { class: 'krow' },
        h('button', { class: 'btn key alt' + (shift && !sym ? ' on' : ''), 'aria-pressed': String(shift && !sym), type: 'button', style: 'flex:1.5 1 0', 'aria-label': 'Shift', onclick: () => { P.shift = !shift; N.render(); } }, ico('shift', 30, 2.2)),
        rows[2].split('').map(key),
        h('button', { class: 'btn key alt', type: 'button', style: 'flex:1.5 1 0', 'aria-label': 'Backspace', onclick: () => set(text.slice(0, -1)) }, ico('back', 32, 2))),
      h('div', { class: 'krow' },
        h('button', { class: 'btn key alt', type: 'button', style: 'flex:1.5 1 0', onclick: () => { P.sym = !sym; N.render(); } }, sym ? 'ABC' : '123'),
        h('button', { class: 'btn key', type: 'button', style: 'flex:6 1 0', 'aria-label': 'Space', onclick: () => text && text.slice(-1) !== ' ' && type(' ') }),
        !sym && h('button', { class: 'btn key alt', type: 'button', style: 'flex:1 1 0', onclick: () => type('-') }, '-'), // the 123 layer has its own
        h('button', { class: 'btn key alt', type: 'button', style: 'flex:1 1 0', onclick: () => type('.') }, '.'),
        h('button', { class: 'btn key go', type: 'button', style: 'flex:2.5 1 0', onclick: submit }, P.goLabel || 'Add'))));
}
