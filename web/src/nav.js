import { h } from './util.js';

// Navigation state. views are rendered by main.js via N.render().
export const N = { view: 'home', params: {}, lastTouch: Date.now(), render: null, sheetEl: null, toggleTheme: null };

export function go(view, params) {
  closeSheet();
  N.view = view;
  N.params = params || {};
  N.render();
}

export function openSheet(el) {
  closeSheet();
  const scrim = h('div', { class: 'scrim', onclick: (e) => { if (e.target === scrim) closeSheet(); } }, el);
  document.getElementById('stage').appendChild(scrim);
  N.sheetEl = scrim;
  return scrim;
}

export function closeSheet() {
  if (N.sheetEl) { N.sheetEl.remove(); N.sheetEl = null; }
}
