import '@fontsource/dm-sans/latin-400.css';
import '@fontsource/dm-sans/latin-500.css';
import '@fontsource/dm-sans/latin-700.css';
import './styles/app.css';
import { h, keyOf, clockParts } from './util.js';
import { S, now, init, refresh, subscribe } from './store.js';
import { N, go, closeSheet } from './nav.js';
import { wantDark, applyTheme } from './theme.js';
import { home } from './views/home.js';
import { night } from './views/night.js';
import { month } from './views/month.js';
import { forecast } from './views/forecast.js';
import { list } from './views/list.js';
import { keyboard } from './views/keyboard.js';
import { eventSheet, daySheet, editSheet } from './views/sheets.js';

// Dev/demo flags: ?layout=grouped|columns|agenda  ?display=id  ?now=ISO  ?theme=light|dark  ?game=husker|packer  ?view=home|night|month|forecast|list  ?list=groceries|todos
const Q = new URLSearchParams(location.search);
const IDLE_MS = 60000;
const stage = document.getElementById('stage');
const app = h('div');
stage.appendChild(app);
let dark = false, manual = null, dayKey = '';

// The page is laid out on a 1280-wide stage and scaled to the screen, so one design fits 1280x720, 1920x1080, etc.
function fit() {
  const s = window.innerWidth / 1280;
  stage.style.transform = 'scale(' + s + ')';
  stage.style.height = window.innerHeight / s + 'px';
}

const VIEWS = { home: () => home(dark), night, month, forecast, list, keyboard };
let shown = { view: null, params: null };
function render() {
  const tops = [].map.call(app.querySelectorAll('.js-scroll'), (e) => e.scrollTop);
  app.innerHTML = '';
  app.appendChild(VIEWS[N.view]());
  if (shown.view === N.view && shown.params === N.params) [].forEach.call(app.querySelectorAll('.js-scroll'), (e, i) => { e.scrollTop = tops[i] || 0; }); // a data refresh keeps your place; navigating resets it
  shown = { view: N.view, params: N.params };
  tickClock();
}
N.render = render;

function tickClock() {
  const c = clockParts(now());
  const els = document.querySelectorAll('.js-clock');
  for (let i = 0; i < els.length; i++) {
    els[i].querySelector('.js-t').textContent = c.t;
    els[i].querySelector('.js-ap').textContent = c.ap;
  }
}

const idleView = () => (dark ? 'night' : 'home');
const idleFor = () => Date.now() - N.lastTouch;

function setDark(v) {
  dark = v;
  applyTheme(stage, dark);
  if (N.view === 'home' || N.view === 'night') go(idleView()); else render();
}

// Light/dark follows the sun, but never flips while someone is using the screen (idle 60 s, or already on the night layout).
function themeTick() {
  const want = wantDark(now());
  if (manual && manual.was !== want) manual = null; // a manual choice lasts until the next sunrise/sunset
  const target = manual ? manual.dark : want;
  if (target !== dark && (idleFor() > IDLE_MS || N.view === 'night')) setDark(target);
}

N.toggleTheme = () => { manual = { dark: !dark, was: wantDark(now()) }; setDark(!dark); };

function tick() {
  tickClock();
  const k = keyOf(now());
  if (k !== dayKey) { dayKey = k; if (N.view === 'home' || N.view === 'night') render(); }
  if (Q.get('view')) return; // demo mode: stay put
  if (N.view !== 'home' && N.view !== 'night' && idleFor() > IDLE_MS) go(idleView());
  else if (N.view === 'home' && dark && idleFor() > IDLE_MS && !N.sheetEl) go('night');
  themeTick();
}

// Re-render after a data change, but not under a finger and never while typing.
let pending = null;
function softRender() {
  if (N.view === 'keyboard') return;
  if (Date.now() - N.lastTouch < 1500) { if (!pending) pending = setTimeout(() => { pending = null; softRender(); }, 1500); return; }
  render();
}

async function boot() {
  try { await init(Q.get('display') || 'fridge', Q.get('now')); } catch (e) { app.textContent = 'Cannot reach the dashboard server.'; setTimeout(boot, 10000); return; }
  S.game = Q.get('game');
  if (Q.get('layout')) S.profile.listLayout = { groceries: Q.get('layout'), todos: Q.get('layout') }; // demo: grouped | columns | agenda
  dark = Q.get('theme') ? Q.get('theme') === 'dark' : wantDark(now());
  if (Q.get('theme')) manual = { dark, was: wantDark(now()) };
  applyTheme(stage, dark);
  N.view = Q.get('view') || idleView();
  const lname = Q.get('list') || 'groceries';
  N.params = { list: lname, text: Q.get('text') || '', title: 'Add to ' + (lname === 'todos' ? 'To do' : 'Groceries'), goLabel: 'Add', suggest: lname === 'groceries' };
  dayKey = keyOf(now());
  fit();
  render();
  const sh = Q.get('sheet'); // demo: ?sheet=event|day|edit
  if (sh === 'event') eventSheet(S.st.calendar.events.filter((e) => e.id === 'e41')[0]);
  if (sh === 'day') daySheet('2026-10-22', S.st.calendar.events);
  if (sh === 'edit') editSheet(lname, S.st.lists[lname].items[2].id);
  window.addEventListener('resize', fit);
  ['touchstart', 'mousedown', 'click'].forEach((t) => document.addEventListener(t, () => { N.lastTouch = Date.now(); }, true));
  subscribe(softRender);
  setInterval(tick, 1000);
  setInterval(refresh, 60000);
}
boot();
