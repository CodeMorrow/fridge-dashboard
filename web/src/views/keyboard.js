import { h, toast, keyOf, addKey } from '../util.js';
import { S, now, addItem } from '../store.js';
import { N, go, closeSheet } from '../nav.js';
import { ico, clock, pill, chip, openItems, dueLabel } from './shared.js';
import { pickDaySheet, pickDayBtn } from './sheets.js';

const LETTERS = ['qwertyuiop', "asdfghjkl'", 'zxcvbnm']; // ' after L as on a phone, so "Mom's" needs no layer switch
const SYMBOLS = ['1234567890', '-/:;()$&@"', ".,?!'"];

// Built-in on-screen keyboard: the Android keyboard may not appear on the frame (verified in Phase 5).
// params: { title, text, caret, goLabel, suggest, list, sectionId, due, onDone(text), onCancel() }; caret: index in text,
// unset = at the end; due: a new to-do's date
export function keyboard() {
  const P = N.params;
  const text = P.text || '';
  const shift = P.shift === undefined ? text.length === 0 : P.shift;
  const sym = !!P.sym;
  const cs = Array.from(text); // letters, not UTF-16 units: the caret never stops inside an emoji (a name typed on a phone)
  const at = P.caret === undefined ? cs.length : Math.min(P.caret, cs.length);
  const before = cs.slice(0, at).join(''), after = cs.slice(at).join('');
  const set = (t, extra) => { P.text = t; P.shift = undefined; P.caret = undefined; P.full = false; if (extra) for (const k in extra) P[k] = extra[k]; N.render(); };
  // read from P, not from this draw: a press on the next key can first type a space still held down (press, below)
  const cur = () => { const l = Array.from(P.text || ''); return { l, i: P.caret === undefined ? l.length : Math.min(P.caret, l.length) }; };
  const type = (c) => { const { l, i } = cur(); if ((P.text || '').length >= 60) { P.full = true; N.render(); } else set(l.slice(0, i).join('') + c + l.slice(i).join(''), { caret: i + 1 }); };
  const erase = () => { const { l, i } = cur(); if (i > 0) set(l.slice(0, i - 1).concat(l.slice(i)).join(''), { caret: i - 1 }); };
  const chars = (t) => Array.from(t).map((c) => h('span', { class: 'ch' }, c)); // one span a letter, so a tap can find its gap
  // the caret stays in view when the text is wider than the field (all caps, a long name typed on a phone)
  const old = document.querySelector('.field .txt'), was = old ? old.scrollLeft : 0; // a redraw keeps the text where it was, so a tap doesn't jump it
  const showCaret = (from) => { const t = document.querySelector('.field .txt'), c = t && t.querySelector('.caret');
    if (c) t.scrollLeft = Math.min(Math.max(from === undefined ? t.scrollLeft : from, c.offsetLeft + 8 - t.clientWidth), Math.max(0, c.offsetLeft - 8)); };
  Promise.resolve().then(() => showCaret(was)); // after this draw is on the page (no queueMicrotask: Chrome 61)
  const caretTo = (i) => { P.caret = i; N.render(); };
  // tap the text: the caret goes to the nearest gap between letters (past the end: the end)
  const tapField = (e) => {
    if (e.target.closest('[aria-label="Clear"]')) return;
    const chs = [...e.currentTarget.querySelectorAll('.ch')];
    const i = chs.findIndex((c) => { const r = c.getBoundingClientRect(); return e.clientX < r.left + r.width / 2; });
    caretTo(i < 0 ? chs.length : i);
  };
  // slide on the space bar: each STEP px moves the caret one letter; a press that never slides types a space
  const STEP = 20;
  let slide = null;
  const spaceDown = (e) => {
    slide = { x: e.clientX, at, moved: false };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {} // keeps the slide when the finger leaves the key; old WebViews may refuse
  };
  const spaceMove = (e) => {
    if (!slide) return;
    const n = Math.trunc((e.clientX - slide.x) / STEP);
    if (!slide.moved && !n) return;
    if (!slide.moved) { slide.moved = true; e.currentTarget.closest('.kbd').classList.add('drag'); e.currentTarget.textContent = '‹  Slide to move the cursor  ›'; }
    const i = Math.max(0, Math.min(cs.length, slide.at + n));
    if (i === P.caret) return;
    P.caret = i; // moved in place: a redraw would replace the key and drop the slide
    const f = document.querySelector('.field .txt'), c = f.querySelector('.caret');
    f.insertBefore(c, f.querySelectorAll('.ch')[i] || null);
    showCaret();
  };
  const spaceUp = () => {
    const s = slide; slide = null;
    if (!s) return;
    if (s.moved) return N.render();
    if (at > 0 && cs[at - 1] !== ' ' && cs[at] !== ' ') type(' '); // no leading or double space
  };
  const spaceCancel = () => { const s = slide; slide = null; if (s && s.moved) N.render(); }; // the system took the press (palm, gesture): no space

  // Typing keys act when the finger lands: in fast typing the next finger is down before the last one lifts, and the browser then sends no click.
  const press = (f) => ({
    onpointerdown: (e) => {
      if (e.button) return;
      N.lastTouch = Date.now(); // the redraw takes this key off the page, so its touch may never reach main.js
      if (slide) { if (slide.moved) return; spaceUp(); } // a thumb still on the space bar: its space comes first; mid-slide the letters are hidden
      f();
    },
    onclick: (e) => { if (e.detail === 0) f(); }, // a keyboard or switch "click" has no pointer
  });

  const secs = P.onDone ? [] : S.st.lists[P.list].sections || []; // choose the store when adding (not when renaming)
  const sid = 'sectionId' in P ? P.sectionId : secs[0] ? secs[0].id : null; // opened without a store (demo link): first store
  const storeName = (secs.filter((s) => s.id === sid)[0] || { name: 'Other' }).name;
  const back = () => go('list', { list: P.list, sec: sid });
  const cancel = () => (P.onCancel ? P.onCancel() : back());
  const submit = () => {
    const t = text.trim();
    if (!t) return toast('Type something first');
    if (P.onDone) return P.onDone(t);
    addItem(P.list, t, sid, P.list === 'todos' ? P.due : null);
    toast('Added ' + t + (secs.length ? ' to ' + storeName : ''));
    back();
  };

  const key = (c) => h('button', { class: 'btn key', type: 'button', ...press(() => type(sym ? c : shift ? c.toUpperCase() : c)) }, sym ? c : shift ? c.toUpperCase() : c);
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
    h('div', { class: 'field hs', style: '--g:0', onclick: tapField },
      h('span', { class: 'txt' }, chars(before), h('span', { class: 'caret' }), chars(after)), h('div', { class: 'grow' }),
      P.full && h('span', { class: 'mu none', role: 'status', style: 'font-size:18px;margin-left:16px' }, '60 letters is the most'), // here, not a toast: that would cover the space bar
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
        h('button', { class: 'btn key alt' + (shift && !sym ? ' on' : ''), 'aria-pressed': String(shift && !sym), type: 'button', style: 'flex:1.5 1 0', 'aria-label': 'Shift', ...press(() => { P.shift = !shift; N.render(); }) }, ico('shift', 30, 2.2)),
        rows[2].split('').map(key),
        h('button', { class: 'btn key alt', type: 'button', style: 'flex:1.5 1 0', 'aria-label': 'Backspace', ...press(erase) }, ico('back', 32, 2))),
      h('div', { class: 'krow' },
        h('button', { class: 'btn key alt', type: 'button', style: 'flex:1.5 1 0', ...press(() => { P.sym = !sym; N.render(); }) }, sym ? 'ABC' : '123'),
        h('button', { class: 'btn key space', type: 'button', style: 'flex:6 1 0', 'aria-label': 'Space', onpointerdown: spaceDown, onpointermove: spaceMove, onpointerup: spaceUp, onpointercancel: spaceCancel,
          onclick: (e) => { if (e.detail === 0) { slide = { moved: false }; spaceUp(); } } }), // a keyboard or switch "click" has no pointer
        !sym && h('button', { class: 'btn key alt', type: 'button', style: 'flex:1 1 0', ...press(() => type('-')) }, '-'), // the 123 layer has its own
        h('button', { class: 'btn key alt', type: 'button', style: 'flex:1 1 0', ...press(() => type('.')) }, '.'),
        // with another finger still down the browser sends no click, so that finger acts as it lifts; acting on pointerdown would let the tap's click land on the next screen
        h('button', { class: 'btn key go', type: 'button', style: 'flex:2.5 1 0', // only a press that began on Add: a key's redraw can drop its pointer, so a finger rolling off it would lift over Add. The id is on P, as a redraw replaces this button
          onpointerdown: (e) => { P.goId = e.pointerId; }, onpointerup: (e) => { if (!e.isPrimary && P.goId === e.pointerId && !(slide && slide.moved)) submit(); }, onclick: submit }, P.goLabel || 'Add'))));
}
