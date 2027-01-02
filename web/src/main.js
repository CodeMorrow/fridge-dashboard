import { tapLog } from './taplog.js';
import '@fontsource/dm-sans/latin-400.css';
import '@fontsource/dm-sans/latin-500.css';
import '@fontsource/dm-sans/latin-700.css';
import './styles/app.css';
import { h, keyOf, clockParts, parts } from './util.js';
import { shouldReload, healthRetryMs, idleLimitMs, reloadWhenUp } from './reload.js';
import { req, report } from './api.js';
import { S, now, init, refresh, refreshSoon, subscribe } from './store.js';
import { N, go, closeSheet } from './nav.js';
import { wantDark, applyTheme, games } from './theme.js';
import { seasonFor, SEASONS } from './season.js';
import { SPRITE } from './weather-icons.js';
import { home, fitCards } from './views/home.js';
import { night } from './views/night.js';
import { month } from './views/month.js';
import { forecast } from './views/forecast.js';
import { list } from './views/list.js';
import { day, fitDay } from './views/day.js';
import { keyboard } from './views/keyboard.js';
import { eventSheet, editSheet, dinnerSheet } from './views/sheets.js';

const fitText = () => { fitCards(app); fitDay(app); };

// Dev/demo flags: ?layout=grouped|columns|agenda  ?display=id  ?now=ISO  ?theme=light|dark  ?game=husker|packer  ?season=christmas|newyear|thanksgiving|valentines|easter|mothers|memorial|fathers|july4|labor|halloween  ?view=home|night|month|forecast|list  ?list=groceries|todos
const Q = new URLSearchParams(location.search);
const IDLE_MS = (+Q.get('idle') || 60) * 1000; // ?idle=3 shortens the 60 s auto-return for demos and tests
document.body.insertAdjacentHTML('afterbegin', SPRITE); // the weather glyphs every <use> points at
const stage = document.getElementById('stage');
const app = h('div');
stage.appendChild(app);
let dark = false, manual = null, dayKey = '';

// The page is laid out on a stage that is `stageWidth` px wide (1280 unless the display profile says otherwise) and scaled to the
// screen, so one design fits 1280x720, 1920x1080, etc. A smaller stageWidth makes everything bigger on screen.
function fit() {
  const s = window.innerWidth / ((S.profile && S.profile.stageWidth) || 1280);
  stage.style.transform = 'scale(' + s + ')';
  stage.style.width = window.innerWidth / s + 'px';
  stage.style.height = window.innerHeight / s + 'px';
}

// A message that stays readable on any screen (the stage is already scaled), then a reload: a blank fridge is the worst outcome.
function fatal(text, afterMs) {
  fit();
  stage.style.color = '#E9F0F4';
  app.innerHTML = '';
  app.appendChild(h('div', { style: 'padding:48px;font-size:32px;line-height:1.4' }, text));
  reloadWhenUp(() => req('GET', '/api/health', null, 5000), () => location.reload(), afterMs);
}

const VIEWS = { home: () => home(dark), night, month, forecast, list, keyboard, day };
let shown = { view: null, params: null };
const broken = h('div', { class: 'stale broken' }, 'Screen not updating');
function render() {
  let el;
  stage.dataset.read = S.reads; // the latest server state a draw was tried with: the e2e waits on it instead of guessing the timing
  try { el = VIEWS[N.view](); } catch (e) {
    report('render failed', e);
    if (!app.firstChild) fatal('Something went wrong. Reloading…', 15000); // otherwise keep showing what is already on screen,
    else if (!broken.parentNode) stage.appendChild(broken); // but say so: a ticking clock over old events looks current
    return;
  }
  if (broken.parentNode) stage.removeChild(broken);
  const tops = [].map.call(app.querySelectorAll('.js-scroll'), (x) => [x.scrollTop, x.scrollLeft]); // left: the Day view's all-day strip
  app.innerHTML = '';
  app.appendChild(el);
  fitText(); // the week's cards and the day's events; they must be on screen to measure
  if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(fitText); // text grows a few px once a font face is in: fit again
  if (shown.view === N.view && shown.params === N.params) [].forEach.call(app.querySelectorAll('.js-scroll'), (x, i) => { const t = tops[i] || [0, 0]; x.scrollTop = t[0]; x.scrollLeft = t[1]; }); // a data refresh keeps your place; navigating resets it
  shown = { view: N.view, params: N.params };
  app.classList.toggle('typing', N.view === 'keyboard'); // messages move clear of the keys
  if ((dark && N.view === 'night') !== stage.classList.contains('dim')) theme(); // any touch leaves night, so the night palette lifts with it
  tickClock();
}
N.render = render;
N.softRender = () => softRender();

function tickClock() {
  const c = clockParts(now());
  const els = document.querySelectorAll('.js-clock');
  for (let i = 0; i < els.length; i++) {
    els[i].querySelector('.js-t').textContent = c.t;
    els[i].querySelector('.js-ap').textContent = c.ap;
  }
}

const theme = () => applyTheme(stage, dark, N.view === 'night');
const idleView = () => (dark ? 'night' : 'home');
const idleFor = () => Date.now() - N.lastTouch;
const idleLimit = () => idleLimitMs(N.view, IDLE_MS);
const bootedAt = Date.now();

function setDark(v) {
  dark = v;
  theme();
  if (N.view === 'home' || N.view === 'night') go(idleView()); else render();
}

// Light/dark follows the sun, but never flips while someone is using the screen (idle 60 s, or already on the night layout).
function themeTick() {
  const want = wantDark(now());
  if (manual && manual.was !== want) manual = null; // a manual choice lasts until the next sunrise/sunset
  const target = manual ? manual.dark : want;
  if (target !== dark && (idleFor() > IDLE_MS || N.view === 'night')) setDark(target);
}

// The menu's Light/Dark only flips the colors: the view stays (the night layout still comes after the idle minute in dark).
N.toggleTheme = () => { manual = { dark: !dark, was: wantDark(now()) }; dark = !dark; theme(); render(); };

// The holiday theme follows the page's own date (so ?now= works); ?season=id forces one for demos.
const seasonToday = () => (Q.get('season') ? SEASONS[Q.get('season')] || null : seasonFor(keyOf(now())));

// Game-day colors switch on by date: a game from a team's schedule feed, or the profile's hand-typed gameSchedule; with two games
// the lower priority number wins (?game=husker in the address still forces one for demos).
function gameToday() {
  if (Q.get('game')) return Q.get('game');
  return (games(S.st.calendar.events)[keyOf(now())] || [])[0] || null;
}

// A game added to today's calendar after boot switches the accent on the next refresh, not at the next reload.
function syncGame() {
  const g = gameToday();
  if (g === S.game) return;
  S.game = g;
  theme();
}

function tick() {
  tickClock();
  const k = keyOf(now());
  if (k !== dayKey) {
    dayKey = k;
    S.game = gameToday();
    S.season = seasonToday();
    theme();
    if (N.view === 'home' || N.view === 'night') render();
    // and read the new day's data now, not at the next minute's poll: the week's 7th day, countdowns, the trash chip, tonight's
    // dinner; its redraw also moves the Today mark on the Day and Month views (softRender, never while typing). refreshSoon: a poll
    // already in flight (it may predate midnight) is read again after it, not skipped
    refreshSoon();
  }
  if (Q.get('view') && !Q.get('idle')) return; // demo mode: stay put
  if (N.sheetEl && idleFor() > idleLimit()) closeSheet(); // a forgotten detail sheet must not sit over the dashboard
  if (N.who && idleFor() > idleLimit()) { N.who = null; if (N.view === 'home') render(); } // nor a forgotten person filter hide events
  if (N.view !== 'home' && N.view !== 'night' && idleFor() > idleLimit()) go(idleView());
  else if (N.view === 'home' && dark && idleFor() > IDLE_MS && !N.sheetEl) go('night');
  themeTick();
  if (!checking && Date.now() >= nextCheck && wantReload()) {
    checking = true; // only reload once the server answers: if it is down, ask again after a growing wait
    req('GET', '/api/health', null, 5000).then(() => { checking = false; fails = 0; if (wantReload()) location.reload(); },
      () => { checking = false; nextCheck = Date.now() + healthRetryMs(++fails); });
  }
}
let checking = false, fails = 0, nextCheck = 0;
const wantReload = () => shouldReload({ upMs: Date.now() - bootedAt, hour: parts(now()).h, idleMs: idleFor(), baseIdleMs: IDLE_MS, nav: N, store: S });

// A change the user just made redraws at once (the next tap must see the new state). Background refreshes wait until
// no finger has touched the screen for 1.5 s, and never redraw while typing.
let pending = null;
function softRender() {
  if (N.view === 'keyboard') return;
  if (N.touching || Date.now() - N.lastTouch < 1500) { if (!pending) pending = setTimeout(() => { pending = null; softRender(); }, 1500); return; }
  render();
}
function onChange(kind) {
  syncGame();
  if (kind === 'local') { if (N.view !== 'keyboard') render(); } else softRender();
}

async function boot() {
  try { await init(Q.get('display') || 'fridge', Q.get('now')); } catch (e) { report('init failed', e); fatal('Starting up… this can take a few minutes.', 10000); return; }
  try {
    S.game = gameToday();
    S.season = seasonToday();
    if (Q.get('layout')) S.profile.listLayout = { groceries: Q.get('layout'), todos: Q.get('layout') }; // demo: grouped | columns | agenda
    dark = Q.get('theme') ? Q.get('theme') === 'dark' : wantDark(now());
    if (Q.get('theme')) manual = { dark, was: wantDark(now()) };
    theme();
    N.view = Q.get('view') || idleView();
    const lname = Q.get('list') || 'groceries';
    N.params = { list: lname, text: Q.get('text') || '', title: lname === 'todos' ? 'Add to-do' : 'Add to Groceries', goLabel: 'Add', suggest: lname === 'groceries' };
    dayKey = keyOf(now());
    fit();
    render();
    const sh = Q.get('sheet'); // demo: ?sheet=event|edit|dinner
    if (sh === 'event') eventSheet(S.st.calendar.events.filter((e) => e.id === 'e41')[0]);
    if (sh === 'dinner') dinnerSheet('2026-10-22');
    if (sh === 'edit') editSheet(lname, S.st.lists[lname].items[2].id);
  } catch (e) { report('boot failed', e); fatal('Something went wrong. Reloading…', 15000); return; }
  window.addEventListener('resize', fit);
  tapLog(document, () => N.view, (msg) => { req('POST', '/api/clientlog', { msg, view: N.view }).catch(() => {}); });
  const up = () => { N.lastTouch = Date.now(); N.touching = false; };
  ['touchstart', 'mousedown', 'click'].forEach((t) => document.addEventListener(t, (e) => {
    N.lastTouch = Date.now(); N.touching = t !== 'click';
    // a redraw can take the touched element off the page; its touchend then goes to it alone, never to the document (adding `up` again is a no-op)
    if (t === 'touchstart') ['touchend', 'touchcancel'].forEach((x) => e.target.addEventListener(x, up));
    const p = e.changedTouches ? e.changedTouches[0] : e; // where a sheet opened by this tap grows from: the finger that just came down, not one already resting
    if (p && p.clientX != null && t !== 'click') { N.tapX = p.clientX; N.tapY = p.clientY; N.tapAt = Date.now(); }
  }, true));
  ['touchend', 'touchcancel', 'mouseup'].forEach((t) => document.addEventListener(t, up, true)); // a finger held down is "in use", however long
  subscribe(onChange);
  setInterval(() => { try { tick(); } catch (e) { report('tick failed', e); } }, 1000);
  setInterval(() => { refresh().catch((e) => report('refresh failed', e)); }, 60000);
}
window.addEventListener('error', (e) => report('', e.error || { message: e.message, stack: (e.filename || '') + ':' + e.lineno + ':' + e.colno }));
window.addEventListener('unhandledrejection', (e) => report('unhandled', e.reason));
boot();
