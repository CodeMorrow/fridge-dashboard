import { h } from './util.js';

// Navigation state. views are rendered by main.js via N.render().
export const N = { view: 'home', params: {}, lastTouch: Date.now(), render: null, softRender: null, sheetEl: null, toggleTheme: null };

export function go(view, params) {
  closeSheet();
  N.view = view;
  N.params = params || {};
  N.render();
}

// A sheet grows out of the spot just tapped (CSS .scrim > .in); one sheet replacing another keeps the backdrop still (.swap).
export function openSheet(el) {
  const swap = !!N.sheetEl;
  closeSheet();
  // role on the scrim: form sheets redraw by replacing the .sheet inside it. No aria-modal: it would hide the toasts (outside the scrim) from a screen reader.
  const title = el.querySelector('h2'); // named by its heading, so TalkBack says more than "dialog"
  const scrim = h('div', { class: 'scrim' + (swap ? ' swap' : ''), role: 'dialog', 'aria-label': title ? title.textContent : null, onclick: (e) => { if (e.target === scrim) closeSheet(); } }, el);
  const stage = document.getElementById('stage');
  el.classList.add('in');
  stage.appendChild(scrim);
  if (Date.now() - (N.tapAt || 0) < 1000) { // no recent tap (a sheet opened by code): it grows from its middle
    const r = stage.getBoundingClientRect(), k = r.width / stage.offsetWidth || 1; // the stage is scaled to the screen; offsets ignore the grow animation's transform
    el.style.transformOrigin = ((N.tapX - r.left) / k - el.offsetLeft) + 'px ' + ((N.tapY - r.top) / k - el.offsetTop) + 'px';
  }
  N.sheetEl = scrim;
  return scrim;
}

export function closeSheet() {
  if (N.sheetEl) { N.sheetEl.remove(); N.sheetEl = null; }
}
