import { h } from './util.js';

// Navigation state. views are rendered by main.js via N.render().
export const N = { view: 'home', params: {}, who: null /* the person picked on home; null = everyone */, lastTouch: Date.now(), render: null, softRender: null, sheetEl: null, toggleTheme: null };

export function go(view, params) {
  if (view === 'keyboard' && N.sheetEl) N.tripOpener = N.opener; // typing for a sheet: the sheet comes back, and so does what opened it
  else if (N.tripOpener) setTimeout(() => { N.tripOpener = null; }); // only a sheet reopened at once (same tick, the keyboard's Done or Cancel) takes it
  closeSheet();
  N.view = view;
  N.params = params || {};
  N.render();
}

// A sheet grows out of the spot just tapped (CSS .scrim > .in); one sheet replacing another keeps the backdrop still (.swap).
export function openSheet(el) {
  const swap = !!N.sheetEl;
  if (!swap) N.opener = (N.view !== 'keyboard' && N.tripOpener) || document.activeElement; // a swap keeps the first opener: the old sheet's button is about to go
  if (N.view !== 'keyboard') N.tripOpener = null; // a sheet opened over the keyboard itself (an error) is no return trip
  closeSheet(false);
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
  scrim.tabIndex = -1; scrim.focus(); // TalkBack and keys move into the sheet, not on through the page behind it (no aria-modal, see above)
  return scrim;
}

export function closeSheet(refocus = true) {
  if (!N.sheetEl) return;
  N.sheetEl.remove(); N.sheetEl = null;
  const o = refocus && N.opener;
  if (refocus) N.opener = null;
  if (!o) return;
  // back to the button that opened it; if a redraw replaced it, to its one twin (same kind, class, text and label). Two alike: neither, not a guess
  const twins = o.isConnected ? [o] : [...document.querySelectorAll(o.tagName)].filter((x) => x.className === o.className && x.textContent === o.textContent && x.getAttribute('aria-label') === o.getAttribute('aria-label'));
  if (twins.length === 1) twins[0].focus();
}
