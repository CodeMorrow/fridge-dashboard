// Browser click-through: starts the server on sample data (NODE_ENV=test never reads server/.env), drives headless Chrome over the
// DevTools protocol, and checks real behavior: taps, sizes, timing, navigation, sections, auto-close. Needs a built web/dist (npm run e2e does that).
// Chrome: set CHROME=/path/to/chrome (macOS default below) and optionally CHROME_ARGS.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SERVER_PORT = +process.env.E2E_PORT || 8199, CDP_PORT = +process.env.E2E_CDP_PORT || 9399; // overridable; defaults unchanged
const base = `http://127.0.0.1:${SERVER_PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];
const profile = mkdtempSync(join(tmpdir(), 'fd-e2e-'));
let fails = 0;
// Page errors since the last check, printed with a FAIL: a flaky step on CI then says whether the page threw (e.g. a redraw that failed).
let pageErrs = [];
const ok = (name, cond, extra = '') => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra ? '  (' + extra + ')' : '')); if (!cond) { fails++; pageErrs.forEach((e) => console.log('  page error: ' + e)); } pageErrs = []; };

let died = ''; // set when the server or Chrome exits early, so waits fail fast
async function until(fn, ms, what) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (died) throw new Error(died); try { const v = await fn(); if (v) return v; } catch {} await sleep(100); } throw new Error('timed out waiting for ' + what); }

procs.push(spawn('node', ['server/src/index.js'], { env: { ...process.env, NODE_ENV: 'test', PORT: String(SERVER_PORT), PLACE: 'Springfield, ST', WRITE_LIMIT: '1000' } /* one fast scripted client makes far more changes a minute than a person */, stdio: ['ignore', 'ignore', 'pipe'] }));
let serverLog = ''; procs[0].stderr.on('data', (c) => { serverLog += c; }); // logProblem lines: page errors must reach them
// CHROME_ARGS adds flags (CI uses --no-sandbox, which Chrome needs when it can't create its sandbox).
const extra = (process.env.CHROME_ARGS || '').split(' ').filter(Boolean);
procs.push(spawn(CHROME, ['--headless=new', '--disable-gpu', ...extra, `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' }));
procs.forEach((p, i) => p.on('exit', (c) => { died = (i ? 'chrome' : 'server') + ' exited early (code ' + c + ')'; }));
const cleanup = () => { procs.forEach((p) => { try { p.kill(); } catch {} }); try { rmSync(profile, { recursive: true, force: true }); } catch {} };
process.on('exit', cleanup);

try {
  await until(async () => (await fetch(base + '/api/health', { signal: AbortSignal.timeout(2000) })).ok, 30000, 'server');
  const tabs = await until(async () => { const t = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`, { signal: AbortSignal.timeout(2000) })).json(); return t.find((x) => x.type === 'page') && t; }, 60000, 'chrome'); // a cold CI runner can take a while to start Chrome (one run timed out at 15 s)
  const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('CDP websocket open timed out')), 10000); ws.onopen = () => { clearTimeout(t); res(); }; ws.onerror = ws.onclose = () => { clearTimeout(t); rej(new Error('CDP websocket failed to open')); }; });
  let id = 0; const waits = {};
  let onEvent = null;
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.method === 'Runtime.exceptionThrown') pageErrs.push(String(((x) => x.description || ('value' in x ? 'Uncaught ' + x.value : ''))(d.params.exceptionDetails.exception || {}) || d.params.exceptionDetails.text).slice(0, 300)); // throw "x" has no description: keep the value
    else if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') pageErrs.push(d.params.args.map((a) => a.description || String(a.value)).join(' ').slice(0, 300));
    else if (d.id && waits[d.id]) waits[d.id](d); else if (d.method && onEvent) onEvent(d);
  };
  await sleep(500); if (died) throw new Error(died + ' (ports in use?)'); // if we lost the port race, the checks above hit someone else's server/Chrome
  const send = (method, params) => new Promise((r, rej) => { const i = ++id; const t = setTimeout(() => rej(new Error('CDP ' + method + ' timed out (chrome gone?)')), 30000); waits[i] = (d) => { clearTimeout(t); r(d); }; ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400)); return r.result.result.value; };
  // the stage's data-read is the latest server state a draw was tried with: wait for one newer than `r` (read in the same ev as the tap that wrote)
  const drawnAfter = (r) => until(() => ev(`+document.getElementById('stage').dataset.read > ${r}`), 8000, 'a server state newer than the write drawn');
  // Wait for the new page to have drawn something (a view or the error message), not a fixed time: a cold CI runner can be slower than any fixed wait.
  const open = async (path) => {
    await send('Page.navigate', { url: base + path });
    const ready = `location.href === ${JSON.stringify(base + path)} && document.readyState === 'complete' && !!document.querySelector('#stage > div > *')`;
    for (let t = Date.now(); Date.now() - t < 20000 && !(await ev(ready).catch(() => false)); ) await sleep(100);
    await sleep(500); // let the first data fetches and layout settle
    // the month view draws its cells before the month's events arrive: wait for them, or a click can open a day without its events
    if (path.includes('view=month')) await until(() => ev(`[...document.querySelectorAll('.cell')].some((c) => / events?$/.test(c.getAttribute('aria-label')))`), 10000, 'month events');
  };
  const wait = (expr, what) => until(() => ev(expr), 10000, what); // poll a page condition instead of sleeping after a click
  const clickText = (txt, sel = 'button') => ev(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.textContent.trim() === ${JSON.stringify(txt)}); if (!b) return false; b.click(); return true; })()`);
  const state = async () => (await fetch(base + '/api/state')).json();
  const groceries = async () => (await state()).lists.groceries;
  const byName = async (n) => (await groceries()).items.find((i) => i.content === n);
  // Change the page's /api/state answers until unpatch(): fn edits the parsed body.
  const patchState = async (fn, urlPattern = '*api/state*') => {
    await send('Fetch.enable', { patterns: [{ urlPattern, requestStage: 'Response' }] });
    onEvent = async (d) => {
      if (d.method !== 'Fetch.requestPaused') return;
      const id = d.params.requestId;
      const body = JSON.parse(Buffer.from((await send('Fetch.getResponseBody', { requestId: id })).result.body, 'base64').toString());
      fn(body);
      await send('Fetch.fulfillRequest', { requestId: id, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from(JSON.stringify(body)).toString('base64') });
    };
  };
  const unpatch = async () => { await send('Fetch.disable'); onEvent = null; };
  await send('Page.enable'); await send('Runtime.enable'); // Runtime: page errors for pageErrs
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false }); // a fixed, known viewport: headless windows are not exactly the size asked for

  // ---------- static headers: hashed assets cached for good, the page re-checked, no framing
  {
    const page = await fetch(base + '/'), html = await page.text(), js = html.match(/\/assets\/[^"]+\.js/);
    const asset = js && await fetch(base + js[0]);
    ok('static: index.html is re-checked each load and cannot be framed', page.headers.get('cache-control') === 'no-cache' && page.headers.get('x-frame-options') === 'DENY' && page.headers.get('content-security-policy') === "frame-ancestors 'none'" && page.headers.get('x-content-type-options') === 'nosniff');
    ok('static: hashed assets are cached for good', !!asset && asset.status === 200 && asset.headers.get('cache-control') === 'max-age=31536000, immutable', js && js[0]);
  }

  // ---------- home, navigation, theme
  await open('/?view=home');
  ok('home: 7 day columns', (await ev(`document.querySelectorAll('.day').length`)) === 7);
  ok('home: today\'s card says "Today" before its date, and only today\'s', (await ev(`[...document.querySelectorAll('.day .dn')].map((d) => d.textContent).join()`)) === 'Today · Wed 21,Thu 22,Fri 23,Sat 24,Sun 25,Mon 26,Tue 27');
  ok('home: a day header shows day icon, high, low, night icon on one line', (await ev(`[...document.querySelectorAll('.day .hd .icp')].every((r) => { const k = [...r.children]; const t = k.map((x) => Math.round(x.getBoundingClientRect().top + x.getBoundingClientRect().height / 2)); return k.length === 3 && k[0].classList.contains('ico') && k[1].classList.contains('tp') && k[2].classList.contains('ico') && Math.max(...t) - Math.min(...t) <= 2 && r.scrollWidth <= r.clientWidth; })`)));
  ok('home: the header row still fits one line at -12° -20°', (await ev(`(() => { const r = document.querySelectorAll('.day .hd .icp')[1], tp = r.querySelector('.tp'), was = tp.innerHTML; tp.innerHTML = '-12° <span>-20°</span>'; const t = [...r.children].map((x) => x.getBoundingClientRect().top + x.getBoundingClientRect().height / 2), fits = Math.max(...t) - Math.min(...t) <= 2 && r.scrollWidth <= r.clientWidth; tp.innerHTML = was; return fits; })()`)));
  ok('home: a busy day shows 3 events and "+1 more", and they fit (Thu 22)', (await ev(`document.fonts.ready.then(() => { const c = [...document.querySelectorAll('.day')][1], evs = c.querySelector('.evs'), m = c.querySelector('.moreln'); return c.querySelectorAll('.evb').length === 3 && m.style.display !== 'none' && m.textContent === '+1 more' && evs.scrollHeight <= evs.clientHeight + 1; })`)));
  ok('home: the dot after "Today" is hidden from screen readers', (await ev(`document.querySelector('.day .dn [aria-hidden="true"]').textContent`)) === '· ');
  const hdBottoms = await ev(`[...document.querySelectorAll('.day .hd')].map((h) => Math.round(h.getBoundingClientRect().bottom))`);
  ok('home: today stands 16px above the other days, whose headers end at one line (game days have a thicker border)', new Set(hdBottoms.slice(1)).size === 1 && hdBottoms[1] - hdBottoms[0] === 16, JSON.stringify(hdBottoms));
  const stripe = () => ev(`[...document.querySelectorAll('.evb')].map((e) => (e.classList.contains('gtags') ? 'game' : (e.querySelector('.n') || {}).textContent) + ' ' + (getComputedStyle(e).borderLeftWidth === '4px' ? getComputedStyle(e).borderLeftColor : 'none')).filter((x) => /^(Dentist|Soccer practice|Lunch with Mom|game) /.test(x)).slice(0, 5).join()`);
  ok('home: each event has its person\'s 4px stripe (John teal, Family purple, Mary orange)', (await stripe()) === 'Dentist none,Soccer practice rgb(122, 76, 201),Lunch with Mom rgb(217, 86, 11),game none,game none', await stripe());
  const shared = () => ev(`[...document.querySelectorAll('.day')[0].querySelectorAll('.evb')].filter((e) => e.textContent.includes('Dentist')).map((e) => e.className + ' ' + getComputedStyle(e).backgroundImage.match(/rgb\\([^)]*\\)/g).join(' ')).join()`);
  ok('home: an event on two calendars is one line with both stripes, Family first', (await shared()) === 'btn evb pm rgb(122, 76, 201) rgb(122, 76, 201) rgb(0, 131, 143) rgb(0, 131, 143)', await shared());
  await open('/?view=home&theme=dark');
  ok('home: dark theme uses the lighter stripe shades', (await stripe()).startsWith('Dentist none,Soccer practice rgb(181, 150, 255)'), await stripe());
  await open('/?view=home');
  await ev(`document.querySelector('.lcard .mini button').click(); document.querySelector('.lcard .mini button').click()`); // a double tap: the second lands on the row that slid up
  ok('home: a double tap checks off only the row that was tapped', (await ev(`/Checked off .Milk/.test((document.querySelector('.toast.undo') || {}).textContent || '')`)));
  ok('home: tapping Milk offers Undo and sends nothing yet', (await ev(`/Checked off .Milk/.test((document.querySelector('.toast.undo') || {}).textContent || '')`)) && (await byName('Milk')).checked === false);
  await sleep(600); // past the double-tap wait: a second, deliberate check-off still works
  await ev(`document.querySelector('.lcard .mini button').click()`);
  ok('home: a check-off after the wait is taken', !(await ev(`/Checked off .Milk/.test(document.querySelector('.toast.undo').textContent)`)));
  await ev(`document.querySelector('.toast.undo button').click()`); // put that one back
  await until(async () => (await byName('Milk')).checked, 10000, 'Milk checked on server');
  ok('home: tapping Milk checks it on the server', (await byName('Milk')).checked === true);

  // ---------- sizes: every tap target at least 56 px high, list checkboxes at least 44 px (stage px; this window is 1:1)
  const tooSmall = await ev(`(() => { const bad = []; for (const sel of ['.evb', '.moreln', '.gtags', '.lhead', '.hd', '.pill', '.round', '.lcard .mini .btn', '.cell']) for (const e of document.querySelectorAll(sel)) { const r = e.getBoundingClientRect(); if (r.height && r.height < 55.5) bad.push(sel + ' ' + Math.round(r.height)); } return bad; })()`);
  ok('home: tap targets are at least 56 px high', tooSmall.length === 0, tooSmall.slice(0, 4).join(', '));
  ok('review notes: saved dinner 18px semibold on two lines, "+ Add dinner" 18px, "+N more" 18px on week and month, holiday picture 4px from the team logos', (await ev(`(() => { const p = document.createElement('div'); p.innerHTML = '<span class="dinner add">+</span><div class="dinner"><div class="lab">Dinner</div><div>Tacos</div></div><span class="btn moreln">+2 more</span><span class="more">+2 more</span><div class="ml"><span class="ico mhol"></span></div>'; document.getElementById('stage').appendChild(p); const cs = (q) => getComputedStyle(p.querySelector(q)); try { return cs('.dinner div + div').fontSize === '18px' && cs('.dinner div + div').webkitLineClamp === '2' && cs('.dinner div + div').overflow === 'hidden' && cs('.dinner div + div').wordBreak === 'break-word' && cs('.dinner.add').fontSize === '18px' && cs('.dinner div + div').fontWeight === '600' && cs('.moreln').fontSize === '18px' && cs('.more').fontSize === '18px' && cs('.ml .mhol').marginRight === '4px'; } finally { p.remove(); } })()`)));
  ok('home: checkboxes are 44 px', (await ev(`[...document.querySelectorAll('.cb')].every((e) => e.getBoundingClientRect().width >= 43.5)`)));
  ok('home: an empty checkbox is outlined in the muted gray (one gray, no --cb)', (await ev(`(() => { const b = document.querySelector('.cb:not(.on)'), p = document.createElement('span'); p.style.color = 'var(--mu)'; b.parentNode.appendChild(p); const want = getComputedStyle(p).color; p.remove(); return !!b && getComputedStyle(b).borderTopColor === want && !getComputedStyle(document.querySelector('.t-light, .t-dark')).getPropertyValue('--cb').trim(); })()`)));
  ok('home: list labels (Groceries, To do) are as big as their items, bold, in the text color', (await ev(`(() => { const l = [...document.querySelectorAll('.lhead .lab')], size = getComputedStyle(document.querySelector('.mini .txt')).fontSize; const p = l[0].appendChild(document.createElement('i')); p.style.color = 'var(--tx)'; const tx = getComputedStyle(p).color; p.remove(); return l.length === 2 && l.every((e) => { const s = getComputedStyle(e); return s.fontSize === size && s.fontWeight === '700' && s.color === tx; }); })()`)));

  ok('home: long event titles are cut after two lines', (await ev(`(() => { const n = document.querySelector('.evb .n'); const s = getComputedStyle(n); return s.webkitLineClamp === '2' && s.overflow === 'hidden'; })()`)));

  const fits = await ev(`(() => { const col = document.querySelectorAll('.day')[0]; const evs = col.querySelector('.evs'); col.querySelectorAll('.evb .n').forEach((n) => { n.textContent = 'A very long event title that keeps going '.repeat(5); }); const box = evs.getBoundingClientRect(); const rows = [...col.querySelectorAll('.evb')].map((b) => Math.round(b.getBoundingClientRect().bottom)); return { fits: rows.every((b) => b <= box.bottom + 1), card: Math.round(box.bottom), rows, nHeight: Math.round(col.querySelector('.evb .n').getBoundingClientRect().height) }; })()`);
  ok('home: with very long titles both events still fit inside their card', fits.fits, JSON.stringify(fits));

  // ---------- groceries list: grouped by store, instant response, keyboard, edit sheet
  await open('/?view=list&list=groceries');
  ok('list: one header per store', (await ev(`[...document.querySelectorAll('.ghead .lab')].map((x) => x.textContent).join('|')`)) === "Hy-Vee|Costco|Trader Joe's");
  ok('list: the header counts what is left and what was checked today; the list ends in one "Show 3 checked today ›" row, no checked rows yet', (await ev(`(() => { const r = document.querySelector('.js-scroll .showdone'); return !document.querySelector('.hdr .pillb') && document.querySelector('.hdr .mu').textContent.endsWith(' · 3 checked today') && !!r && r.textContent === 'Show 3 checked today ›' && r.getBoundingClientRect().height >= 55.5 && !document.querySelector('.js-scroll .name.done'); })()`)));
  await ev(`(() => { const sc = document.querySelector('.js-scroll'); sc.style.flex = 'none'; sc.style.height = '300px'; })()`); // a longer list: the row is below the fold of a short box
  await ev(`document.querySelector('.js-scroll .showdone').click()`); await wait(`!!document.querySelector('.js-scroll .name.done')`, 'checked rows');
  ok('list: the tap scrolls to the checked items', (await ev(`(() => { const sc = document.querySelector('.js-scroll'), r = sc.getBoundingClientRect(), l = document.querySelector('.donelab').getBoundingClientRect(); return sc.scrollTop > 0 && l.top >= r.top - 1 && l.top < r.bottom; })()`)));
  ok('list: the row opens Checked today in place: the heading and the checked items', (await ev(`(() => { const sc = document.querySelector('.js-scroll'); return !sc.querySelector('.showdone') && [...sc.querySelectorAll('.lab2')].some((x) => x.textContent === 'Checked today') && sc.querySelectorAll('.name.done').length === 3; })()`)));
  ok('list: the open checked items stay open when a store chip is tapped', await (async () => { await ev(`[...document.querySelectorAll('.chip2')].find((b) => b.textContent === 'Costco').click()`); await sleep(300); return ev(`!document.querySelector('.showdone') && document.querySelectorAll('.js-scroll .name.done').length === 3`); })());
  ok('list: store names keep their capitalisation', (await ev(`getComputedStyle(document.querySelector('.ghead .lab')).textTransform`)) === 'none');
  const t = await ev(`(async () => { const row = [...document.querySelectorAll('.lrow .main')].find((b) => b.textContent.includes('Eggs')); const t0 = performance.now(); row.click(); while (performance.now() - t0 < 1000) { if ([...document.querySelectorAll('.done')].some((x) => x.textContent === 'Eggs')) return performance.now() - t0; await new Promise((r) => setTimeout(r, 10)); } return -1; })()`);
  ok('list: a tap shows on screen within 300 ms', t >= 0 && t < 300, Math.round(t) + ' ms');
  await ev(`[...document.querySelectorAll('.lrow .main')].find((b) => b.textContent.includes('Eggs')).click()`); await wait(`[...document.querySelectorAll('.lrow .name')].some((x) => x.textContent === 'Eggs' && !x.classList.contains('done'))`, 'Eggs unchecked'); // uncheck again
  await sleep(500); // a "stays unchecked" check needs time to pass: a stale handler would re-check the row after a beat
  ok('list: a second tap right away toggles back (no stale handler)', (await ev(`[...document.querySelectorAll('.lrow .name')].some((x) => x.textContent === 'Eggs' && !x.classList.contains('done'))`)));
  const listSmall = await ev(`(() => { const bad = []; for (const sel of ['.lrow .main', '.lrow .edit', '.chip2', '.addbtn', '.ghead .edit']) for (const e of document.querySelectorAll(sel)) { const r = e.getBoundingClientRect(); if (r.height && r.height < 55.5) bad.push(sel + ' ' + Math.round(r.height)); } return [...bad, ...[...document.querySelectorAll('.cb.big')].filter((e) => e.getBoundingClientRect().width < 43.5).map(() => 'cb')]; })()`);
  ok('list: tap targets 56 px, checkboxes 44 px', listSmall.length === 0, listSmall.slice(0, 4).join(', '));
  await clickText('Costco', '.chip2'); await wait(`[...document.querySelectorAll('.chip2.sel')].some((x) => x.textContent.trim() === 'Costco')`, 'Costco selected');
  await clickText('Bread', '.chip2'); await until(() => byName('Bread'), 10000, 'Bread on server');
  ok('list: quick add goes to the selected store (Costco)', (await byName('Bread')) && (await byName('Bread')).sectionId === 's2');
  await ev(`[...document.querySelectorAll('.lrow')].find((r) => r.textContent.includes('Bread')).querySelector('.edit').click()`); await wait(`!!document.querySelector('.sheet')`, 'edit sheet');
  ok('edit sheet: store chips shown, content scrolls, Close/actions pinned', (await ev(`(() => { const s = document.querySelector('.sheet'); const b = s.querySelector('.sbody'); const a = s.querySelector('.act'); return document.querySelectorAll('.sheet .chip2').length >= 4 && getComputedStyle(b).overflowY === 'auto' && a.getBoundingClientRect().bottom <= s.getBoundingClientRect().bottom; })()`)));
  await clickText("Trader Joe's", '.sheet .chip2'); await wait(`[...document.querySelectorAll('.sheet .chip2.sel')].some((x) => x.textContent.trim() === "Trader Joe's")`, "Trader Joe's selected");
  ok('a sheet is a dialog to a screen reader, named by its heading, still after it redraws', await ev(`(() => { const s = document.querySelector('.scrim'), t = s.querySelector('h2'); return s.getAttribute('role') === 'dialog' && !!document.querySelector('.scrim > .sheet') && !!t && s.getAttribute('aria-label') === t.textContent && !!t.textContent; })()`));
  await clickText('Save', '.act'); await until(async () => (await byName('Bread')).sectionId === 's3', 10000, 'Bread moved on server');
  ok('edit sheet: moving an item to another store saves', (await byName('Bread')).sectionId === 's3');
  await ev(`[...document.querySelectorAll('.lrow')].find((r) => r.textContent.includes('Bread')).querySelector('.edit').click()`); await wait(`!!document.querySelector('.sheet')`, 'edit sheet');
  await clickText('Costco', '.sheet .chip2'); await wait(`[...document.querySelectorAll('.sheet .chip2.sel')].some((x) => x.textContent.trim() === 'Costco')`, 'Costco selected (unsaved)');
  await clickText('Delete', '.act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Delete \u201cBread\u201d?'`, 'delete confirm');
  ok('delete: asks first, nothing removed yet', !!(await ev(`[...document.querySelectorAll('.lrow')].some((r) => r.textContent.includes('Bread'))`)) && !!(await byName('Bread')));
  await clickText('Cancel', '.sheet .act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Edit item'`, 'back to edit sheet');
  ok('delete: Cancel returns to the edit sheet with the unsaved draft, Bread kept', !!(await byName('Bread')) && (await byName('Bread')).sectionId === 's3' && !(await ev(`!!document.querySelector('.toast.undo')`))
    && (await ev(`[...document.querySelectorAll('.sheet .chip2.sel')].map((x) => x.textContent.trim()).join()`)) === 'Costco');
  await clickText('Delete', '.act'); await wait(`!!document.querySelector('.sheet h2') && document.querySelector('.sheet h2').textContent.startsWith('Delete')`, 'delete confirm');
  await clickText('Delete', '.sheet .act'); await wait(`!!document.querySelector('.toast.undo')`, 'undo toast');
  ok('the Undo toast is a polite live region, so it is read out', await ev(`(() => { const t = document.querySelector('.toast.undo'); return t.getAttribute('role') === 'status' && t.getAttribute('aria-live') === 'polite'; })()`));
  ok('delete: the row leaves at once, an Undo toast shows, the server is not called yet', !(await ev(`[...document.querySelectorAll('.lrow')].some((r) => r.textContent.includes('Bread'))`)) && (await ev(`!!document.querySelector('.toast.undo')`)) && !!(await byName('Bread')));
  await clickText('Undo', '.toast button'); await wait(`[...document.querySelectorAll('.lrow')].some((r) => r.textContent.includes('Bread'))`, 'Bread row back');
  ok('delete: Undo brings the row back and it was never deleted', !!(await byName('Bread')) && !!(await ev(`[...document.querySelectorAll('.lrow')].some((r) => r.textContent.includes('Bread'))`)));
  await ev(`[...document.querySelectorAll('.lrow')].find((r) => r.textContent.includes('Bread')).querySelector('.edit').click()`); await wait(`!!document.querySelector('.sheet')`, 'edit sheet');
  await clickText('Delete', '.act'); await wait(`!!document.querySelector('.sheet h2') && document.querySelector('.sheet h2').textContent.startsWith('Delete')`, 'delete confirm');
  await clickText('Delete', '.sheet .act'); await until(async () => !(await byName('Bread')), 9000, 'Bread deleted after the 6 s Undo window');
  ok('delete: left alone, it is deleted on the server when the toast ends', !(await byName('Bread')));
  await clickText('Add item', 'button'); await wait(`!!document.querySelector('.kbd')`, 'keyboard');
  ok('keyboard: opens with a store row', (await ev(`!!document.querySelector('.kbd') && [...document.querySelectorAll('.lab2')].some((x) => x.textContent === 'Store')`)));
  await clickText('Hy-Vee', '.chip2'); await wait(`[...document.querySelectorAll('.chip2.sel')].some((x) => x.textContent.trim() === 'Hy-Vee')`, 'Hy-Vee selected');
  for (const k of ['R', 'i', 'c', 'e']) await clickText(k, '.key');
  ok('keyboard: typed text shows', (await ev(`document.querySelector('.field .txt').textContent`)) === 'Rice');
  await clickText('Add', '.key'); await until(() => byName('Rice'), 10000, 'Rice on server');
  ok('keyboard: Add lands in the chosen store', (await byName('Rice')) && (await byName('Rice')).sectionId === 's1');

  // ---------- a finger on the screen while an add is saving: its row stays put, and the screen keeps updating afterwards
  for (const end of ['touchEnd', 'touchCancel']) { // cancel: what the browser sends when it takes the touch over for a scroll
    await open('/?view=list&list=groceries');
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    await ev(`(() => { const s = XMLHttpRequest.prototype.send; XMLHttpRequest.prototype.send = function (b) { if (b) setTimeout(() => s.call(this, b), 500); else s.call(this, b); }; })()`); // the add's reply lands under the finger
    const had = (await groceries()).items.map((i) => i.id);
    await ev(`[...document.querySelectorAll('.wrap .chip2')].pop().click()`); // the last quick-add chip
    const p = await ev(`(() => { const r = document.querySelector('.lrow .main'); window.__row = r; const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, id: 0 }; })()`);
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
    const added = await until(async () => (await groceries()).items.find((i) => had.indexOf(i.id) < 0), 5000, 'the add on the server'); await sleep(400);
    ok('list: the reply to an add does not redraw the row under a finger (' + end + ')', await ev(`window.__row.isConnected`));
    await ev(`void window.__row.remove()`); // any other redraw under a finger (a failed save): the touched row is gone when it lifts
    const r0 = await ev(`+document.getElementById('stage').dataset.read`);
    for (const dy of [30, 60, 90]) await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...p, y: p.y - dy }] }); // a scroll, not a tap: no click follows to tidy up
    await send('Input.dispatchTouchEvent', { type: end, touchPoints: [] });
    ok('list: a finger lifted from a row that is gone still counts as lifted: the screen keeps updating (' + end + ')', await drawnAfter(r0).catch((e) => { if (died) throw e; return false; }));
    await send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await fetch(`${base}/api/lists/groceries/items/${added.id}`, { method: 'DELETE', headers: { 'x-dashboard': '1' } });
  }

  // ---------- layouts
  await open('/?view=list&list=groceries&layout=columns');
  ok('columns layout: one column per store', (await ev(`document.querySelectorAll('.col').length`)) === 3);
  await open('/?view=list&list=todos&layout=agenda');
  ok('agenda layout groups to-dos by due date', (await ev(`[...document.querySelectorAll('.ghead .lab')].map((x) => x.textContent).slice(0, 2).join('|')`)) === 'Today|Tomorrow');
  ok('agenda: no due chip under Today and Tomorrow (the heading says it), later dated sections keep theirs', (await ev(`(() => { const out = {}; let lab = null; for (const el of document.querySelectorAll('.js-scroll > *')) { if (el.classList.contains('ghead')) lab = el.querySelector('.lab').textContent; else if (el.classList.contains('lrow') && !el.querySelector('.name.done')) (out[lab] = out[lab] || []).push(!!el.querySelector('.due')); } return !out.Today.some(Boolean) && !out.Tomorrow.some(Boolean) && Object.keys(out).filter((l) => l !== 'Today' && l !== 'Tomorrow' && l !== 'No date').every((l) => out[l].every(Boolean)); })()`)));

  // ---------- to-do due dates: chips and "Pick a day…" on the add screen and on the edit sheet (today is Wed Oct 21)
  {
    const todoBy = async (n) => (await state()).lists.todos.items.find((i) => i.content === n);
    const dueChips = () => ev(`[...document.querySelectorAll('.chip2')].filter((c) => c.closest('.hs, .wrap') && [...c.parentNode.children].some((x) => x.textContent === 'Due') || c.closest('.sbody')).map((c) => (c.classList.contains('sel') ? '*' : '') + c.textContent.trim()).join('|')`);
    const typeWord = async (w) => { for (const k of w) await clickText(k, '.key'); };
    await open('/?view=list&list=todos');
    await ev(`document.querySelector('.addbtn').click()`); await wait(`!!document.querySelector('.kbd')`, 'to-do keyboard');
    ok('to-do keyboard: a Due row, None picked, then Pick a day…', (await dueChips()) === '*None|Today|Tomorrow|Fri|Sat|Pick a day…', await dueChips());
    ok('to-do keyboard: the calendar icon keeps 8 px from "Pick a day…"', (await ev(`getComputedStyle(document.querySelector('.pickday .ico')).marginRight`)) === '8px');
    await clickText('Tomorrow', '.chip2'); await typeWord('Call'); await clickText('Add', '.key');
    await until(async () => ((await todoBy('Call')) || {}).due === '2026-10-22', 10000, 'Call due tomorrow on the server');
    ok('to-do keyboard: Add saves the picked due date', true);
    await ev(`document.querySelector('.addbtn').click()`); await wait(`!!document.querySelector('.kbd')`, 'to-do keyboard again');
    ok('to-do keyboard: the next add starts with no date', (await dueChips()).startsWith('*None|'));
    await clickText('Pick a day…', '.chip2'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'October 2026'`, 'day picker');
    ok('day picker: this month, past days disabled, no way back before this month', await ev(`(() => { const d = (l) => document.querySelector('.pickgrid [aria-label="' + l + '"]'); return d('Tuesday, October 20').disabled && !d('Wednesday, October 21').disabled && !document.querySelector('[aria-label="Previous month"]') && document.querySelectorAll('.pickgrid .btn').length === 31; })()`));
    ok('day picker: day buttons are tap targets (56 px; offsetHeight, the sheet may still be growing in)', await ev(`[...document.querySelectorAll('.pickgrid .btn')].every((b) => b.offsetHeight >= 56)`));
    await ev(`document.querySelector('[aria-label="Next month"]').click()`); await wait(`document.querySelector('.sheet h2').textContent === 'November 2026'`, 'November in the picker');
    await ev(`document.querySelector('.pickgrid [aria-label="Sunday, November 15"]').click()`); await wait(`!!document.querySelector('.pickgrid .sel')`, 'Nov 15 picked');
    await clickText('Done', '.sheet .act'); await wait(`!document.querySelector('.sheet') && !!document.querySelector('.kbd')`, 'back on the keyboard');
    ok('day picker: Done puts the day on the keyboard as the picked chip', (await dueChips()) === 'None|Today|Tomorrow|Fri|Sat|*Nov 15|Pick a day…', await dueChips());
    await typeWord('Vet'); await clickText('Add', '.key');
    await until(async () => ((await todoBy('Vet')) || {}).due === '2026-11-15', 10000, 'Vet due Nov 15 on the server');
    ok('to-do keyboard: Add saves a picked day', true);
    await wait(`[...document.querySelectorAll('.lrow')].some((r) => r.textContent.includes('Vet'))`, 'Vet row');
    await ev(`[...document.querySelectorAll('.lrow')].find((r) => r.textContent.includes('Vet')).querySelector('.edit').click()`); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Edit to-do'`, 'edit to-do');
    await clickText('Pick a day…', '.sheet .chip2'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'November 2026'`, 'picker opens at the to-do\'s month');
    ok('day picker: opens on the to-do\'s own day', await ev(`document.querySelector('.pickgrid .sel').getAttribute('aria-label') === 'Sunday, November 15' && !!document.querySelector('[aria-label="Previous month"]')`));
    await ev(`document.querySelector('.pickgrid [aria-label="Monday, November 30"]').click()`);
    await clickText('Cancel', '.sheet .act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Edit to-do'`, 'back to the edit sheet');
    ok('day picker: Cancel goes back to the edit sheet with the date unchanged', (await dueChips()).includes('*Nov 15'), await dueChips());
    await clickText('Pick a day…', '.sheet .chip2'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'November 2026'`, 'picker again');
    await ev(`document.querySelector('.pickgrid [aria-label="Saturday, November 28"]').click()`);
    await clickText('Done', '.sheet .act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Edit to-do'`, 'edit sheet after Done');
    ok('day picker: Done goes back to the edit sheet with the new day picked, nothing saved yet', (await dueChips()).includes('*Nov 28') && (await todoBy('Vet')).due === '2026-11-15', await dueChips());
    await clickText('Save', '.sheet .act'); await until(async () => (await todoBy('Vet')).due === '2026-11-28', 10000, 'Vet moved to Nov 28');
    ok('edit sheet: Save keeps the picked day', !(await ev(`!!document.querySelector('.sheet')`)));
    await ev(`[...document.querySelectorAll('.lrow')].find((r) => r.textContent.includes('Vet')).querySelector('.edit').click()`); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Edit to-do'`, 'edit to-do again');
    await clickText('Tomorrow', '.sheet .chip2'); await wait(`!!document.querySelector('.sheet .chip2.sel') && document.querySelector('.sheet .chip2.sel').textContent === 'Tomorrow'`, 'draft Tomorrow');
    await clickText('Pick a day…', '.sheet .chip2'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'October 2026'`, 'picker on the draft month');
    for (const mo of ['November 2026', 'December 2026', 'January 2027']) { await ev(`document.querySelector('[aria-label="Next month"]').click()`); await wait(`document.querySelector('.sheet h2').textContent === ${JSON.stringify(mo)}`, mo); }
    ok('day picker: Next month rolls into January 2027, Friday the 1st under F', await ev(`(() => { const g = [...document.querySelector('.pickgrid').children]; const i = g.indexOf(document.querySelector('[aria-label="Friday, January 1"]')); return i === 7 + 5 && g[i % 7].textContent === 'F'; })()`));
    await clickText('Cancel', '.sheet .act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Edit to-do'`, 'edit sheet after Cancel');
    ok('day picker: Cancel keeps the edit sheet\'s unsaved draft (Tomorrow)', (await dueChips()).includes('*Tomorrow'), await dueChips());
    await clickText('Cancel', '.sheet .act'); await wait(`!document.querySelector('.sheet')`, 'edit sheet closed');
    await ev(`document.querySelector('.addbtn').click()`); await wait(`!!document.querySelector('.kbd')`, 'to-do keyboard (cancel trip)');
    await clickText('Today', '.chip2'); await clickText('Pick a day…', '.chip2'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'October 2026'`, 'picker from the keyboard');
    await clickText('Cancel', '.sheet .act'); await wait(`!document.querySelector('.sheet') && !!document.querySelector('.kbd')`, 'keyboard after Cancel');
    ok('day picker: Cancel from the add screen goes back to the keyboard with Today still picked', (await dueChips()).startsWith('None|*Today|'), await dueChips());
    await clickText('Cancel', '.hdr .btn'); await wait(`!document.querySelector('.kbd')`, 'left the keyboard');
  }

  // ---------- long lists scroll and keep their place
  for (let i = 1; i <= 30; i++) await fetch(base + '/api/lists/todos/items', { method: 'POST', headers: { 'content-type': 'application/json', 'x-dashboard': '1' }, body: JSON.stringify({ content: 'Extra to-do ' + i }) });
  await open('/?view=list&list=todos&layout=grouped');
  const dims = await ev(`(() => { const s = document.querySelector('.js-scroll'); return [s.scrollHeight, s.clientHeight]; })()`);
  ok('long list overflows its box and scrolls', dims[0] > dims[1] + 100, dims.join(' > '));
  await ev(`document.querySelector('.js-scroll').scrollTop = 400`); await wait(`document.querySelector('.js-scroll').scrollTop >= 300`, 'scrolled');
  const r25 = await ev(`[...document.querySelectorAll('.lrow .main')].find((b) => b.textContent.includes('Extra to-do 25')).click(), +document.getElementById('stage').dataset.read`); await wait(`![...document.querySelectorAll('.lrow .name')].some((x) => x.textContent === 'Extra to-do 25') && /^Show \\d+ done today/.test(document.querySelector('.showdone').textContent)`, 'to-do 25 checked'); // the data change re-renders the list; the checked one goes behind "Show N done today"
  await drawnAfter(r25); // the write's refresh re-renders the list; the check must run after that
  ok('scroll position survives a data change', (await ev(`document.querySelector('.js-scroll').scrollTop`)) >= 300);

  // ---------- month, Day view, event sheet, theme toggle
  await open('/?view=month');
  await ev(`document.querySelector('[aria-label="Next month"]').click()`); await wait(`document.querySelector('h1').textContent === 'November 2026'`, 'November');
  ok('month: Next shows November 2026', (await ev(`document.querySelector('h1').textContent`)) === 'November 2026');
  ok('month: another month has no Today pill', (await ev(`[...document.querySelectorAll('.hdr .btn')].some((b) => b.textContent.trim() === 'Today')`)) === false);
  await clickText('This month', '.hdr .btn'); await wait(`(document.querySelector('h1') || {}).textContent === 'October 2026'`, 'This month from November');
  ok('month: This month from another month goes back to this month', true);
  await clickText('Today', '.hdr .btn'); await wait(`(document.querySelector('h1') || {}).textContent === 'Wednesday, October 21' && !!document.querySelector('.tl')`, 'Today in this month');
  ok('month: Today in this month opens today\'s Day view', true);
  await clickText('Back', '.hdr .btn'); await wait(`(document.querySelector('h1') || {}).textContent === 'October 2026'`, 'back to the month');
  ok('day view: Back goes back to today\'s month', true);
  await open('/?view=month');
  await ev(`[...document.querySelectorAll('.cell')].find((c) => c.getAttribute('aria-label').startsWith('Saturday, October 17')).click()`); await wait(`(document.querySelector('h1') || {}).textContent === 'Saturday, October 17' && !!document.querySelector('.tl')`, 'Oct 17 day view');
  ok('day view: Back is the first thing in the header, then the date, then ‹ Today ›', (await ev(`[...document.querySelector('.hdr').children].slice(0, 5).map((e) => e.getAttribute('aria-label') || e.textContent.trim()).join('|')`)) === 'Back|Saturday, October 17|Previous day|Today|Next day');
  ok('day view: all-day events are chips across the top of the timeline, with no side card', (await ev(`(() => { const s = document.querySelector('.tlc .adstrip'), c = s && s.querySelector('.adc'); return !!c && c.textContent === "Robin's birthday" && s.compareDocumentPosition(document.querySelector('.tl')) === Node.DOCUMENT_POSITION_FOLLOWING && getComputedStyle(c.querySelector('.adi'), '::before').width === '14px' && ![...document.querySelectorAll('.side .lab')].some((l) => l.textContent === 'All day'); })()`)));
  await ev(`document.querySelector('.adc').click()`); await wait(`(document.querySelector('.sheet h2') || {}).textContent === "Robin's birthday"`, 'all-day event sheet');
  ok('day view: an all-day chip opens its event', true);
  await clickText('Close', '.sheet .act'); await wait(`!document.querySelector('.sheet')`, 'all-day sheet closed');
  await ev(`document.querySelector('.hdr .round[aria-label="Next day"]').click()`); await wait(`document.querySelector('h1').textContent === 'Sunday, October 18'`, 'Oct 18');
  ok('day view: a day with no all-day events has no strip', !(await ev(`!!document.querySelector('.adstrip')`)));
  { // a crowded day: six all-day events (one shared by two people) and two 15-minute ones. The strip stays one row and the boxes stay tap targets
    const ad = (id, title, cal, more) => ({ id, title, start: '2026-10-27', end: '2026-10-29', allDay: true, location: '', calendarName: cal, ...more });
    const tm = (id, title, a, b) => ({ id, title, start: '2026-10-27T' + a + ':00-05:00', end: '2026-10-27T' + b + ':00-05:00', allDay: false, location: '', calendarName: 'John' });
    await patchState((body) => { if (body.dinner) body.dinner.recent = ['Tacos', 'Soup']; if (!body.events) return; body.events.push(ad('a1', 'Grandma visiting', 'John', { calendars: ['John', 'Mary'] }), ad('a2', 'Spirit week: pajama day at the elementary school, bring a stuffed animal', 'Mary'), ad('a3', 'Trash pickup moved', 'John'),
      ad('a4', 'Library books due', 'Mary'), ad('a5', 'Half day', 'John'), ad('a6', 'Dentist reminder', 'Mary'), tm('t1', 'Call', '09:00', '09:15'), tm('t2', 'Pills', '09:30', '09:45')); }, '*api/*'); // calendar reads get the events, state reads recent dinners (for the redraw below)
    await open('/?view=month');
    await ev(`[...document.querySelectorAll('.cell')].find((c) => c.getAttribute('aria-label').startsWith('Tuesday, October 27')).click()`); await wait(`(document.querySelector('h1') || {}).textContent === 'Tuesday, October 27' && document.querySelectorAll('.adc').length === 6`, 'crowded day');
    await sleep(1000); // the day's own read (also patched) answers and redraws
    const m = JSON.parse(await ev(`JSON.stringify((() => { const s = document.querySelector('.adstrip'), t = document.querySelector('.tl').getBoundingClientRect(), c = document.querySelector('.tlc').getBoundingClientRect();
      const small = [...document.querySelectorAll('.tev, .adc')].filter((e) => e.getBoundingClientRect().height < 55.5).map((e) => e.textContent + ' ' + Math.round(e.getBoundingClientRect().height));
      const out = [...document.querySelectorAll('.tev')].filter((e) => { const r = e.getBoundingClientRect(); return r.top < t.top - 1 || r.bottom > t.bottom + 1; }).length;
      const two = getComputedStyle(document.querySelector('.adc.pm .adi'), '::before');
      const one = document.querySelector('.adc.pp .adi'), t1 = one.querySelector('.t');
      return { strip: s.offsetHeight, scrolls: s.scrollWidth > s.clientWidth, small, out, tlInCard: t.bottom <= c.bottom + 1, twoW: two.width, twoColors: two.backgroundImage.split('rgb(').slice(1).map((x) => x.split(')')[0]).filter((x, i, a) => a.indexOf(x) === i).length, // distinct opaque colors
        oneDot: getComputedStyle(one, '::before').backgroundColor !== 'rgba(0, 0, 0, 0)', inSpan: [...document.querySelectorAll('.adc')].every((b) => b.children.length === 1 && b.firstChild.tagName === 'SPAN' && getComputedStyle(b.firstChild).display === 'flex' && b.firstChild.firstChild.className === 't'), gapPx: getComputedStyle(document.querySelector('.adc')).marginLeft, ell: getComputedStyle(t1).textOverflow,
        longCut: [...document.querySelectorAll('.adc')].some((b) => b.offsetWidth <= 420 && b.querySelector('.t').scrollWidth > b.querySelector('.t').clientWidth) }; })())`));
    ok('day view: many all-day events stay one row (69 px + 12 margin = day.js STRIP_PX) that scrolls sideways', m.strip === 69 && m.scrolls, JSON.stringify(m));
    ok('day view: with the all-day strip, short events and chips are still tap targets (56 px) and inside the timeline', m.small.length === 0 && m.out === 0 && m.tlInCard, JSON.stringify(m));
    ok('day view: a shared all-day event shows one bar per person (2 people: 11 px, two colors), a single person\'s chip a dot in their color', m.twoW === '11px' && m.twoColors >= 2 && m.oneDot && m.inSpan, JSON.stringify(m)); // inSpan: the dot and the "…" need a flex span, not the button (Chrome 61)
    ok('day view: chips are spaced by margin (Chrome 61 has no flex gap), a long title is cut with "…" at 420 px', m.gapPx === '8px' && m.ell === 'ellipsis' && m.longCut, JSON.stringify(m));
    await ev(`document.querySelector('.adstrip').scrollLeft = 300`);
    await ev(`document.querySelector('.side .pillb').click()`); await wait(`!!document.querySelector('.sheet .chip2')`, 'dinner sheet');
    await ev(`[...document.querySelectorAll('.sheet .chip2')].find((c) => !c.classList.contains('sel')).click()`);
    const rDin = await ev(`[...document.querySelectorAll('.sheet .act')].find((b) => b.textContent === 'Save').click(), +document.getElementById('stage').dataset.read`);
    await drawnAfter(rDin);
    ok('day view: a redraw after a change keeps the swiped all-day strip where it was', (await ev(`!!document.querySelector('.side .v') && document.querySelector('.adstrip').scrollLeft`)) === 300);
    await ev(`document.querySelector('.hdr .round[aria-label="Next day"]').click()`); await wait(`document.querySelector('h1').textContent === 'Wednesday, October 28' && document.querySelectorAll('.adc').length >= 5`, 'Oct 28');
    ok('day view: the next day\'s strip starts at its first chip', (await ev(`document.querySelector('.adstrip').scrollLeft`)) === 0);
    await unpatch();
  }
  await open('/');
  await ev(`document.querySelectorAll('.day .hd')[1].click()`); await wait(`!!document.querySelector('.tl')`, 'card header opens the day');
  ok('home: a day card\'s header opens that day, not the forecast', (await ev(`document.querySelector('h1').textContent`)) === 'Thursday, October 22');
  await open('/?view=month');
  ok('month: no cell clips its content (a cut-off "+N more" or chip)', (await ev(`[...document.querySelectorAll('.cell')].filter((c) => c.scrollHeight > c.clientHeight + 1 || [...c.querySelectorAll('.ev,.more')].some((e) => e.getBoundingClientRect().bottom > c.getBoundingClientRect().bottom)).length`)) === 0);
  ok('month: this month\'s past days are muted, today and after are not', (await ev(`(() => { const c = (a) => [...document.querySelectorAll('.cell')].find((x) => x.getAttribute('aria-label').startsWith(a)); const mu = (a) => { const x = c(a); return x.classList.contains('past') && getComputedStyle(x.querySelector('.num')).color === getComputedStyle(document.querySelector('.wd')).color; };
    return mu('Saturday, October 17') && mu('Monday, October 12') && !c('Wednesday, October 21').classList.contains('past') && !c('Thursday, October 22').classList.contains('past') && !c('Wednesday, September 30').classList.contains('past'); })()`)));
  const chips = await ev(`[...document.querySelectorAll('.cell .ev')].map((e) => (e.classList.contains('gtag') ? 'g ' : e.classList.contains('pm') ? 'm ' : 'p ') + getComputedStyle(e).borderLeftWidth).join()`);
  ok('month: event chips have the person stripe, game chips do not', chips.includes('p 4px') && chips.includes('g 0px') && chips.includes('m 0px') && !/p 0px|g 4px/.test(chips), chips);
  ok('month: cells have readable labels', (await ev(`[...document.querySelectorAll('.cell')].some((c) => c.getAttribute('aria-label') === 'Thursday, October 22, 4 events')`)));
  await ev(`[...document.querySelectorAll('.cell')].find((c) => c.getAttribute('aria-label').startsWith('Thursday, October 22, 4 events')).click()`); await wait(`(document.querySelector('h1') || {}).textContent === 'Thursday, October 22' && document.querySelectorAll('.tev').length > 0`, 'day view');
  ok('month: a cell opens its Day view with its 4 events', (await ev(`document.querySelectorAll('.tev').length`)) === 4);
  await ev(`[...document.querySelectorAll('.tev')].find((b) => b.textContent.startsWith('Pediatrician')).click()`); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Pediatrician'`, 'Pediatrician sheet');
  ok('month: event sheet shows Pediatrician', (await ev(`document.querySelector('.sheet h2').textContent`)) === 'Pediatrician');
  await clickText('Close', '.sheet .act'); await wait(`!document.querySelector('.sheet')`, 'sheet closed');
  await ev(`document.querySelector('.hdr .round[aria-label="Next day"]').click()`); await wait(`(document.querySelector('h1') || {}).textContent === 'Friday, October 23'`, 'next day');
  await clickText('Back', '.hdr .btn'); await wait(`(document.querySelector('h1') || {}).textContent === 'October 2026' && document.querySelectorAll('.cell').length > 0`, 'back to the month');
  ok('day view: Back goes back to the month it came from, after stepping days', true);
  await ev(`document.querySelector('[aria-label="Next month"]').click()`); await wait(`(document.querySelector('h1') || {}).textContent === 'November 2026'`, 'November');
  await ev(`[...document.querySelectorAll('.cell')].find((c) => c.getAttribute('aria-label').startsWith('Sunday, November 1')).click()`); await wait(`(document.querySelector('h1') || {}).textContent === 'Sunday, November 1'`, 'Nov 1 day view');
  await ev(`document.querySelector('.hdr .round[aria-label="Previous day"]').click()`); await wait(`(document.querySelector('h1') || {}).textContent === 'Saturday, October 31'`, 'back into October');
  await clickText('Back', '.hdr .btn'); await wait(`(document.querySelector('h1') || {}).textContent === 'November 2026' && document.querySelectorAll('.cell').length > 0`, 'back to November');
  ok('day view: Back goes back to a month other than today\'s, also after stepping into another month', true);
  await open('/?view=month');
  await ev(`[...document.querySelectorAll('.cell')].find((c) => c.getAttribute('aria-label').startsWith('Saturday, October 31')).click()`); await wait(`document.querySelectorAll('.tev[aria-label*=" game, "]').length === 2`, 'game day view');
  ok('month: a game day\'s Day view names each game\'s team in its label, with no visible tag, and shows the holiday picture after the date', (await ev(`[...document.querySelectorAll('.tev[aria-label*=" game, "]')].map((t) => t.getAttribute('aria-label').split(',')[0]).join() + '|' + document.querySelectorAll('.tev .gtag').length + '|' + !!document.querySelector('.hdr .dhol svg')`)) === 'Husker game,Packer game|0|true');
  const full = JSON.parse(await ev(`(() => { const hd = document.querySelector('.hdr'), t = document.querySelector('h1'); t.textContent = 'Wednesday, September 30'; const w = document.createElement('span'); w.className = 'stale'; w.textContent = "Couldn't load events"; hd.insertBefore(w, hd.querySelector('.grow').nextSibling); const m = { hdS: hd.scrollWidth, hdC: hd.clientWidth, h1S: t.scrollWidth, h1C: t.clientWidth, ell: getComputedStyle(t).textOverflow, clock: document.querySelector('.hdr .clock').getBoundingClientRect().right, right: hd.getBoundingClientRect().right }; w.remove(); return JSON.stringify(m); })()`));
  ok('day view: a full header (long date, holiday, logos, load warning) cuts the date with an ellipsis, never pushes the clock off', full.hdS <= full.hdC + 1 && full.h1S > full.h1C && full.ell === 'ellipsis' && full.clock <= full.right + 1, JSON.stringify(full));
  // ---------- dinner: add, change and remove from the Day view
  const dinnerOn = async (d) => ((await (await fetch(`${base}/api/state`)).json()).dinner.week || {})[d];
  await open('/?view=month');
  await ev(`[...document.querySelectorAll('.cell')].find((c) => c.getAttribute('aria-label').startsWith('Thursday, October 22')).click()`); await wait(`!!document.querySelector('.side .pillb')`, 'day view');
  ok('dinner: the Day view offers Add dinner when none is set', (await ev(`document.querySelector('.side .pillb').textContent`)) === '+ Add dinner');
  await clickText('+ Add dinner', '.side .pillb'); await wait(`!!document.querySelector('.sheet .input')`, 'dinner sheet');
  await clickText('Type a dinner…', '.sheet .input'); await wait(`!!document.querySelector('.kbd')`, 'keyboard');
  for (const k of ['T', 'a', 'c', 'o', 's']) await clickText(k, '.key');
  await clickText('Done', '.key'); await wait(`!!document.querySelector('.sheet .input')`, 'dinner sheet again');
  ok('dinner: the typed name comes back from the keyboard as the selected chip', (await ev(`document.querySelector('.sheet .chip2.sel').textContent`)) === 'Tacos');
  await clickText('Save', '.sheet .act'); await wait(`!document.querySelector('.sheet') && (document.querySelector('.side .v') || {}).textContent === 'Tacos'`, 'day view with dinner');
  ok('dinner: Save returns to the Day view showing the dinner', true);
  await until(async () => (await dinnerOn('2026-10-22')) === 'Tacos', 10000, 'dinner on the server');
  await clickText('Change', '.side .pillb'); await wait(`!!document.querySelector('.sheet .input')`, 'dinner sheet');
  await clickText('Remove', '.sheet .act'); await wait(`!document.querySelector('.sheet') && !document.querySelector('.side .v')`, 'day view without dinner');
  await until(async () => (await dinnerOn('2026-10-22')) === undefined, 10000, 'dinner removed on the server');
  ok('dinner: Remove clears the day on the server', (await dinnerOn('2026-10-22')) === undefined);
  await open('/?view=home');
  await ev(`[...document.querySelectorAll('.day')].find((d) => d.querySelector('.dn').textContent === 'Thu 22').querySelector('.evfill').click()`);
  await wait(`document.querySelector('h1') && document.querySelector('h1').textContent === 'Thursday, October 22' && document.querySelectorAll('.tev').length > 0`, 'day view');
  ok('home: the empty part of a day card opens the day view', true);
  ok('day view: every event and button is a tap target (56 px)', (await ev(`[...document.querySelectorAll('.tev, .adc, .hdr .btn, .pillb')].every((e) => e.getBoundingClientRect().height >= 55.5)`)));
  ok('day view: event boxes stay inside the timeline', (await ev(`(() => { const t = document.querySelector('.tl').getBoundingClientRect(); return [...document.querySelectorAll('.tev')].every((e) => { const r = e.getBoundingClientRect(); return r.top >= t.top - 1 && r.bottom <= t.bottom + 1 && r.left >= t.left - 1 && r.right <= t.right + 1; }); })()`)));
  await ev(`(() => { const t = document.querySelector('.tev'); t.focus(); t.click(); })()`); await wait(`!!document.querySelector('.sheet .kv')`, 'event sheet from the day view');
  ok('day view: tapping an event opens its details', (await ev(`document.querySelector('.sheet h2').textContent === document.querySelector('.tev b').textContent`)));
  ok('a sheet takes focus when it opens', await ev(`document.activeElement === document.querySelector('.scrim')`));
  await clickText('Close', '.sheet .act'); await wait(`!document.querySelector('.sheet')`, 'event sheet closed');
  ok('closing a sheet puts focus back on what opened it', await ev(`document.activeElement === document.querySelector('.tev')`));
  ok('day view: Close goes back to the day view', (await ev(`document.querySelector('h1').textContent`)) === 'Thursday, October 22');
  const tevText = await ev(`document.querySelector('.tev').textContent`);
  await ev(`(() => { const t = document.querySelector('.tev'); t.focus(); t.click(); })()`); await wait(`!!document.querySelector('.sheet .kv')`, 'event sheet again');
  await clickText('Edit', '.sheet .act'); await wait(`document.querySelector('.sheet h2') && document.querySelector('.sheet h2').textContent === 'Edit event'`, 'event form');
  const tapChip = () => ev(`(() => { const c = [...document.querySelectorAll('.sheet .chip2')].find((x) => x.textContent.trim() === 'All day'); c.focus(); c.click(); })()`); // focused first, as a real tap would
  await tapChip();
  ok('a tap inside a sheet keeps focus in the sheet', await ev(`document.activeElement === document.querySelector('.scrim')`));
  await tapChip();
  await ev(`document.querySelector('.sheet .btn.input').click()`); await wait(`!!document.querySelector('.key.go')`, 'keyboard from the event form');
  await clickText('Done', '.key.go'); await wait(`document.querySelector('.sheet h2') && document.querySelector('.sheet h2').textContent === 'Edit event'`, 'event form after the keyboard');
  await clickText('Cancel', '.sheet .act'); await wait(`!!document.querySelector('.sheet .kv')`, 'event sheet after Cancel');
  await clickText('Close', '.sheet .act'); await wait(`!document.querySelector('.sheet')`, 'event sheet closed after the keyboard trip');
  ok('after a trip to the keyboard, closing puts focus back on the (redrawn) event', await ev(`document.activeElement.classList.contains('tev') && document.activeElement.textContent === ${JSON.stringify(tevText)}`));
  await ev(`document.querySelector('.hdr .round[aria-label="Next day"]').click()`); await wait(`document.querySelector('h1').textContent === 'Friday, October 23'`, 'next day');
  ok('day view: the arrow steps to the next day', true);
  await clickText('Back', '.hdr .btn'); await wait(`!!document.querySelector('.day')`, 'home');
  ok('day view: Back goes back home (opened from the week)', true);
  ok('home: today with no dinner shows "+ Add dinner" at the bottom of its card, and no other day does', (await ev(`(() => { const d = [...document.querySelectorAll('.day')]; const a = d[0].querySelector('.dinner.add'); return !!a && a.textContent === '+ Add dinner' && d[0].lastElementChild === a && d.slice(1).every((x) => !x.querySelector('.dinner.add')); })()`)));
  ok('home: "+ Add dinner" is a plain strip (no fill, readable text), not the list screen\'s filled Add button', (await ev(`(() => { const a = document.querySelector('.day .dinner.add'); const s = getComputedStyle(a); return s.backgroundColor === 'rgba(0, 0, 0, 0)' && s.color !== getComputedStyle(a.parentElement).backgroundColor && a.getBoundingClientRect().height < 72; })()`)));
  await ev(`document.querySelector('.day .dinner.add').click()`); await wait(`!!document.querySelector('.sheet .input')`, 'dinner sheet from the card');
  ok('home: "+ Add dinner" opens the dinner picker for today', (await ev(`document.querySelector('.sheet').textContent`)).includes('Wednesday, October 21'));
  await clickText('Cancel', '.sheet .act'); await sleep(300);
  ok('home: Cancel in the dinner picker opened from the card goes back to the week, not to a day sheet', (await ev(`!document.querySelector('.sheet') && document.querySelectorAll('.day').length === 7`)));
  await ev(`document.querySelector('.day .dinner.add').click()`); await wait(`!!document.querySelector('.sheet .input')`, 'dinner sheet from the card again');
  await clickText('Type a dinner…', '.sheet .input'); await wait(`!!document.querySelector('.kbd')`, 'keyboard');
  for (const k of ['C', 'h', 'i', 'l', 'i']) await clickText(k, '.key');
  await clickText('Done', '.key'); await wait(`!!document.querySelector('.sheet .input')`, 'dinner sheet after the keyboard');
  await clickText('Save', '.sheet .act'); await wait(`!document.querySelector('.sheet') && !!document.querySelector('.day .dinner:not(.add)')`, 'week with the new dinner');
  ok('home: Save from the card (after a trip to the keyboard) goes back to the week, and the dinner strip takes the place of "+ Add dinner"', (await ev(`(() => { const c = document.querySelector('.day'); return !document.querySelector('.sheet') && !c.querySelector('.dinner.add') && c.querySelector('.dinner').textContent === 'DinnerChili'; })()`)));
  await until(async () => (await dinnerOn('2026-10-21')) === 'Chili', 10000, 'card dinner on the server');
  await fetch(base + '/api/dinner/2026-10-21', { method: 'PUT', headers: { 'content-type': 'application/json', 'x-dashboard': '1' }, body: JSON.stringify({ name: '' }) });
  const putDinner = (name) => fetch(base + '/api/dinner/2026-10-22', { method: 'PUT', headers: { 'content-type': 'application/json', 'x-dashboard': '1' }, body: JSON.stringify({ name }) });
  await putDinner('Chicken noodle soup with grilled cheese sandwiches'); // long: leaves room for one event, then takes what is left
  let thu;
  try {
    await open('/?view=home');
    thu = await ev(`document.fonts.ready.then(() => { const c = [...document.querySelectorAll('.day')][1], evs = c.querySelector('.evs'), m = c.querySelector('.moreln'); return { fits: evs.scrollHeight <= evs.clientHeight + 1, more: m.style.display === 'none' ? '' : m.textContent, evs: c.querySelectorAll('.evb').length, dinner: (() => { const n = c.querySelector('.dinner div + div'); return { h: n.getBoundingClientRect().height, whole: n.scrollHeight <= n.clientHeight + 1 }; })() }; })`);
  } finally { await putDinner(''); } // later checks expect Thu 22 without a dinner
  ok('home: a long dinner name takes two lines or more while there is room, and the events that no longer fit go into "+N more" (Thu 22)', thu.dinner.h > 35 && thu.dinner.whole && thu.fits && thu.evs === 1 && thu.more === '+3 more', JSON.stringify(thu));
  await open('/?view=home');
  const before = await ev(`document.getElementById('stage').className`);
  // focus first, as a real tap does; then wait out the 250 ms grow, or sizes are measured mid-scale
  const tapMenu = async () => { await ev(`(() => { const b = document.querySelector('.hdr [aria-label="Menu"]'); b.focus(); b.click(); })()`); await wait(`!!document.querySelector('.sheet.menu')`, 'menu'); await sleep(350); };
  const pressed = () => ev(`[...document.querySelectorAll('.mopt.sel')].map((b) => b.textContent).join()`);
  const cls = () => ev(`document.getElementById('stage').className`);
  ok('menu: the home header has the ☰ button and none of the Month, 10-day or light/dark buttons', (await ev(`(() => { const b = [...document.querySelectorAll('.hdr button:not(.warnp):not(.who)')]; return b.length === 1 && b[0].getAttribute('aria-label') === 'Menu' && !!b[0].querySelector('svg'); })()`)));
  await tapMenu();
  ok('menu: a dialog named Menu, under the header and inside the screen', (await ev(`(() => { const s = document.querySelector('.sheet.menu').getBoundingClientRect(), h = document.querySelector('.hdr').getBoundingClientRect(); const b = document.querySelector('.hdr [aria-label="Menu"]').getBoundingClientRect(); return document.querySelector('.scrim').getAttribute('aria-label') === 'Menu' && Math.abs(s.right - b.right) <= 2 && s.top >= h.bottom && s.right <= innerWidth && s.bottom <= innerHeight; })()`)));
  ok('menu: 7 days, Month, 10-day forecast, Light, Dark, each at least 56 px high', (await ev(`[...document.querySelectorAll('.mopt')].map((b) => b.textContent + (b.getBoundingClientRect().height >= 55.5 ? '' : ' small')).join()`)) === '7 days,Month,10-day forecast,Light,Dark');
  ok('menu: 7 days and the current theme are marked', (await pressed()) === '7 days,Light', await pressed());
  ok('menu: the views say which page is current, only Light and Dark are toggles', (await ev(`[...document.querySelectorAll('.mopt')].map((b) => b.getAttribute('aria-current') || b.getAttribute('aria-pressed') || '-').join()`)) === 'page,-,-,true,false');
  await clickText('7 days', '.mopt');
  ok('menu: 7 days closes it, and focus is back on ☰', (await ev(`!document.querySelector('.scrim') && document.activeElement.getAttribute('aria-label') === 'Menu'`)));
  await tapMenu(); await ev(`document.querySelector('.scrim').click()`);
  ok('menu: a tap outside closes it', (await ev(`!document.querySelector('.scrim') && !!document.querySelector('.week')`)));
  await tapMenu(); await clickText('Light', '.mopt');
  ok('menu: picking the theme already shown changes nothing and closes', (await cls()) === before && (await ev(`!document.querySelector('.scrim')`)));
  await tapMenu(); await clickText('Dark', '.mopt');
  ok('menu: Dark flips at once, closes, stays on home (no night layout), focus back on ☰', (await cls()) === 't-dark' && (await ev(`!document.querySelector('.scrim') && !document.querySelector('.bigclock') && !!document.querySelector('.day') && document.activeElement.getAttribute('aria-label') === 'Menu'`)));
  await tapMenu();
  ok('menu: in dark, Dark is the marked one', (await pressed()) === '7 days,Dark', await pressed());
  await clickText('Light', '.mopt');
  ok('menu: Light flips back', (await cls()) === before);
  for (const [label, sel] of [['Month', '.cell'], ['10-day forecast', '.credit']]) {
    await open('/?view=home'); await tapMenu(); await clickText(label, '.mopt'); await wait(`!!document.querySelector('${sel}')`, label);
    ok(`menu: ${label} is reachable, and the menu is gone`, (await ev(`!document.querySelector('.scrim')`)));
  }
  // the menu is placed in stage px: on a scaled screen its right edge must still meet the button's
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  try {
    await open('/?view=home'); await tapMenu();
    const edge = await ev(`(() => { const s = document.querySelector('.sheet.menu').getBoundingClientRect(), b = document.querySelector('.hdr [aria-label="Menu"]').getBoundingClientRect(), st = document.getElementById('stage'); return { off: s.right - b.right, scale: st.getBoundingClientRect().width / st.offsetWidth }; })()`);
    ok('menu: on a 1920x1080 screen (scaled stage) its right edge matches the ☰ button', Math.abs(edge.scale - 1.5) < 0.01 && Math.abs(edge.off) <= 2, JSON.stringify(edge));
  } finally { await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false }); }
  await open('/?view=home&idle=2'); await tapMenu(); await sleep(4500);
  ok('menu: closes itself after the idle time', (await ev(`!document.querySelector('.scrim') && !!document.querySelector('.week')`)));

  // ---------- game days (sample data: Huskers Sat Oct 24 at 7 PM, Packers Sun Oct 25, both on Sat Oct 31; "now" is Wed Oct 21)
  const HUSKER = 'rgb(228, 28, 56)', PACKER = 'rgb(32, 55, 49)';
  const col = (label) => `[...document.querySelectorAll('.day')].find((c) => c.querySelector('.dn').textContent === ${JSON.stringify(label)})`;
  const colInfo = (label) => ev(`(() => { const c = ${col(label)}; const box = c.querySelector('.evs').getBoundingClientRect(); return { game: c.classList.contains('game'), bg: getComputedStyle(c).backgroundImage, hd: getComputedStyle(c.querySelector('.hd')).backgroundImage, tags: [...c.querySelectorAll('.gtag')].map((t) => t.textContent), aria: c.querySelector('.gtags') ? c.querySelector('.gtags').getAttribute('aria-label') : '', text: c.textContent, fits: [...c.querySelectorAll('.evs > *')].every((b) => b.getBoundingClientRect().bottom <= box.bottom + 1) }; })()`);
  const accent = () => ev(`document.getElementById('stage').style.getPropertyValue('--ac').trim()`);
  await open('/?view=home');
  let c = await colInfo('Sat 24');
  ok('game day: a week column days ahead is tinted, tagged and labelled, with the kickoff in time order among the events, without the long game title', c.game && c.bg.includes(HUSKER) && c.tags.join() === '🏈 Husker game' && c.aria === 'Saturday, October 24, Husker game at 7:00 PM' && !c.text.includes('Nebraska') && c.text.includes('Birthday party') && c.fits && c.text.indexOf('9:00 AM') < c.text.indexOf('2:00 PM') && c.text.indexOf('2:00 PM') < c.text.indexOf('7:00🏈 Husker game'), JSON.stringify(c).slice(0, 300));
  ok('week: AM/PM only on a card\'s first time and where it switches (Sat 24: 9:00 AM, 2:00 PM, then a bare 7:00)', c.text.includes('9:00 AM') && c.text.includes('2:00 PM') && !c.text.includes('7:00 PM') && c.aria.endsWith('at 7:00 PM'), c.text.slice(0, 120));
  ok('game day: before the day itself the screen keeps its blue accent', (await accent()) === '#1D5FD6');
  // the logo files are git-ignored, so a clean checkout has none (a missing logo removes itself): then 0 stickers is fine
  ok('game day: team stickers (at most one per game) never cover the day name', (await ev(`(() => ['Sat 24'].every((l) => { // one game; the two-game day is not in this 7-day window
    const c = [...document.querySelectorAll('.day')].find((d) => d.querySelector('.dn').textContent === l), n = 1;
    const rg = document.createRange(); rg.selectNodeContents(c.querySelector('.dn')); const dn = rg.getBoundingClientRect(), st = [...c.querySelectorAll('.stk')];
    const hb = document.querySelector('.hdr').getBoundingClientRect().bottom; // and they stay below the header row (pills, clock)
    return st.length <= n && st.every((s) => { const r = s.getBoundingClientRect(); return r.top >= hb + 1 && (r.right <= dn.left || r.bottom <= dn.top || r.left >= dn.right); });
  }))()`)));
  await ev(`${col('Sat 24')}.querySelector('.gtags').click()`); await wait(`document.querySelectorAll('.tev').length > 0`, 'day view');
  ok('game day: the day view still shows the game with its real title and time, without a tag', (await ev(`[...document.querySelectorAll('.tev')].some((r) => r.textContent.startsWith('Nebraska vs. Iowa7:00 PM'))`)), await ev(`[...document.querySelectorAll('.tev')].map((r) => r.textContent).join('|')`));
  await open('/?view=month');
  const cell = (aria) => ev(`(() => { const c = [...document.querySelectorAll('.cell')].find((x) => x.getAttribute('aria-label').startsWith(${JSON.stringify(aria)})); return c && { bg: getComputedStyle(c).backgroundImage, tags: [...c.querySelectorAll('.gtag')].map((t) => t.textContent), text: c.textContent }; })()`);
  const m24 = await cell('Saturday, October 24, Husker game');
  ok('game day: the month cell is tinted and tagged, with the kickoff time, instead of showing the game title', !!m24 && m24.bg.includes(HUSKER) && m24.tags.join() === '7:00 🏈 Husker' && !m24.text.includes('Nebraska'), JSON.stringify(m24));
  const m31 = await cell('Saturday, October 31, Halloween, Husker game and Packer game'); // the holiday is named first
  ok('game day: two games on one day split the month cell, Husker side first', !!m31 && m31.bg.indexOf(HUSKER) >= 0 && m31.bg.indexOf(HUSKER) < m31.bg.indexOf(PACKER) && m31.tags.join() === '2:30 🏈 Husker,7:15 🏈 Packer', JSON.stringify(m31));
  ok('month: Halloween shows its picture left of the team logos, inside the cell; other days have none', (await ev(`(() => { const c = [...document.querySelectorAll('.cell')].find((x) => x.getAttribute('aria-label').startsWith('Saturday, October 31')); const ml = c && c.querySelector('.ml');
    const kids = ml ? [...ml.children].map((x) => x.className) : []; const r = ml && ml.getBoundingClientRect(), cr = c && c.getBoundingClientRect(), n = c && c.querySelector('.num').getBoundingClientRect();
    return kids[0] === 'ico mhol' && kids.slice(1).every((k) => k === 'glogo mlg') /* CI has no logo files: a missing logo removes itself */ && !!ml.querySelector('svg') && r.right <= cr.right && r.left > n.right && document.querySelectorAll('.mhol').length === 1; })()`)));
  await patchState((body) => { body.calendar.events.push({ id: 'x1', title: 'Packers at Bears', start: '2026-10-24T11:00:00-05:00', end: '2026-10-24T14:15:00-05:00', allDay: false, location: '', calendarName: 'Packers', team: 'packer', sport: '🏈' }); });
  await open('/?view=home');
  c = await colInfo('Sat 24');
  ok('game day: two games on one day split the week column and header, Husker side first; both games show, in time order, and with 4 lines of room both events too', c.bg.indexOf(HUSKER) >= 0 && c.bg.indexOf(HUSKER) < c.bg.indexOf(PACKER) && c.hd.indexOf(HUSKER) < c.hd.indexOf(PACKER) && c.hd.indexOf(HUSKER) >= 0 && c.tags.join() === '🏈 Packer game,🏈 Husker game' && c.text.includes('Farmers market') && c.text.includes('Birthday party') && c.aria === 'Saturday, October 24, Packer game at 11:00 AM' && c.fits, JSON.stringify(c).slice(0, 300));
  await open('/?view=home&now=2026-10-24T09:00:00-05:00');
  ok('game day: with two games today the lower priority number (Huskers) takes the screen', (await accent()) === '#E41C38');
  ok('game day: today\'s card keeps the 3px width, painted by the team gradient', (await ev(`(() => { const c = getComputedStyle(document.querySelector('.day.today')); return c.borderTopWidth + ' ' + c.borderTopColor; })()`)) === '3px rgba(0, 0, 0, 0)', await ev(`(() => { const c = getComputedStyle(document.querySelector('.day.today')); return c.borderTopWidth + ' ' + c.borderTopColor; })()`));
  ok('game day: today\'s header overlaps the border by 1px, so no hairline shows', (await ev(`(() => { const d = document.querySelector('.day.today'), h = d.querySelector('.hd'); return [h.offsetLeft, h.offsetTop, h.offsetWidth - d.clientWidth].join(); })()`)) === '-1,-1,2', await ev(`(() => { const d = document.querySelector('.day.today'), h = d.querySelector('.hd'); return [h.offsetLeft, h.offsetTop, h.offsetWidth - d.clientWidth].join(); })()`));
  await open('/?view=home&theme=dark');
  await open('/?view=home&theme=dark&now=2026-10-24T09:00:00-05:00');
  ok('game day: a dark two-team header stays inside the team border', (await ev(`(() => { const d = document.querySelector('.day.today'), h = d.querySelector('.hd'); return [h.offsetLeft, h.offsetTop, h.offsetWidth - d.clientWidth].join(); })()`)) === '0,0,0', await ev(`(() => { const d = document.querySelector('.day.today'), h = d.querySelector('.hd'); return [h.offsetLeft, h.offsetTop, h.offsetWidth - d.clientWidth].join(); })()`));
  await open('/?view=home&theme=dark');
  const darkSplit = await ev(`[...document.querySelectorAll('.day .hd')].map((h) => Math.round(h.getBoundingClientRect().bottom) + (h.classList.contains('split') ? 's' : ''))`);
  ok('game day: in the dark theme a two-game header (team stripe on top) still ends at the same line as the others', darkSplit.some((x) => x.endsWith('s')) && new Set(darkSplit.slice(1).map((x) => x.replace('s', ''))).size === 1 /* today stands higher */, JSON.stringify(darkSplit));
  await unpatch();
  await open('/?view=home&now=2026-10-24T09:00:00-05:00');
  ok('game day: on a game day that is today the card still says "Today · Sat 24", on one line', (await ev(`(() => { const d = document.querySelector('.day .dn'); return d.textContent === 'Today · Sat 24' && d.scrollWidth <= d.clientWidth && d.getBoundingClientRect().height < 30; })()`)));
  c = await colInfo('Sun 25');
  ok('game day: on the day the whole screen takes the team accent and there is no game chip', (await accent()) === '#E41C38' && (await ev(`document.querySelectorAll('.hdr .chip').length === 1 && !document.querySelector('.hdr .chip').textContent.includes('game day')`)));
  ok('game day: the other team\'s later game stays tinted in its own color', c.game && c.bg.includes(PACKER) && c.tags.join() === '🏈 Packer game');
  await open('/?view=home&game=packer');
  ok('game day: ?game=packer still forces the Packer accent for demos', (await accent()) === '#203731');

  // ---------- sheets grow from the tap
  await open('/?view=home&now=2026-10-21T10:00:00-05:00');
  const grow = await ev(`(() => {
    const b = document.querySelector('.day .evb:not(.gtags)'), r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: x, clientY: y })); b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: x, clientY: y })); b.click();
    const s = document.querySelector('.scrim > *'), st = document.getElementById('stage').getBoundingClientRect(), k = st.width / 1280;
    const o = s.style.transformOrigin.split(' ').map(parseFloat);
    return { dx: Math.round(o[0] + s.offsetLeft - (x - st.left) / k), dy: Math.round(o[1] + s.offsetTop - (y - st.top) / k), anim: getComputedStyle(s).animationName, swap: document.querySelector('.scrim').className };
  })()`);
  ok('sheets: a tapped event opens a sheet that grows from the tap point, the backdrop fading in', Math.abs(grow.dx) <= 1 && Math.abs(grow.dy) <= 1 /* offsetLeft is whole pixels */ && grow.anim === 'grow' && grow.swap === 'scrim', JSON.stringify(grow));
  await clickText('Edit', '.sheet .act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Edit event'`, 'edit sheet');
  ok('sheets: details to edit keeps the backdrop still', (await ev(`document.querySelector('.scrim').className`)) === 'scrim swap');
  await ev(`document.querySelector('[aria-label="Start later"]').click()`);
  ok('sheets: a stepper redraw inside the sheet does not grow it again', (await ev(`getComputedStyle(document.querySelector('.scrim > *')).animationName`)) === 'none');
  await clickText('Cancel', '.sheet .act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent !== 'Edit event'`, 'details again');
  await clickText('Close', '.sheet .act');

  // ---------- next up chip
  await open('/?view=home&now=2026-10-21T11:35:00-05:00');
  ok('home: 40 min before the Dentist a next-up chip comes first in the header and is not cut off', (await ev(`(() => { const c = document.querySelector('.hdr .chip'); const g = c.parentNode.getBoundingClientRect(); const r = c.getBoundingClientRect(); return c.classList.contains('next') && c.textContent === 'Dentistin 40 min' && r.right <= g.right && c.scrollWidth <= c.clientWidth; })()`)));

  // ---------- our anniversary: today turns gold
  await patchState((body) => { if (body.calendar) body.calendar.events.push({ id: 'anv', title: 'Our anniversary', start: '2026-10-21', end: '2026-10-22', allDay: true, location: '', calendarName: 'John' }); });
  await open('/?view=home&now=2026-10-20T08:00:00-05:00');
  ok('anniversary: a day ahead, no card is gold yet', (await ev(`document.querySelectorAll('.day.gold').length`)) === 0);
  await open('/?view=home&now=2026-10-21T08:00:00-05:00');
  const au = JSON.parse(await ev(`JSON.stringify((() => { const d = document.querySelector('.day'), css = (e) => getComputedStyle(e); return { gold: document.querySelectorAll('.day.gold').length, hd: css(d.querySelector('.hd')).backgroundColor, spark: !!d.querySelector('.spark svg'), chip: document.querySelector('.hdr .chip').textContent }; })())`));
  ok('anniversary: today\'s card and the chip are gold, with a sparkle', au.gold === 1 && au.hd === 'rgb(243, 217, 153)' && au.spark && au.chip === 'Happy anniversary!', JSON.stringify(au));
  ok('anniversary: today\'s raised card keeps the 3px gold outline', (await ev(`(() => { const c = getComputedStyle(document.querySelector('.day.today')); return c.borderTopWidth + ' ' + c.borderTopColor; })()`)) === '3px rgb(201, 151, 31)', await ev(`(() => { const c = getComputedStyle(document.querySelector('.day.today')); return c.borderTopWidth + ' ' + c.borderTopColor; })()`));
  ok('anniversary: the overlapping header carries its own 1px of gold', (await ev(`(() => { const d = document.querySelector('.day.today'), h = d.querySelector('.hd'); return [h.offsetLeft, h.offsetTop, h.offsetWidth - d.clientWidth].join(); })()`)) === '-1,-1,2' && (await ev(`(() => { const c = getComputedStyle(document.querySelector('.day.today .hd')); return c.borderTopWidth + ' ' + c.borderLeftWidth + ' ' + c.borderTopColor; })()`)) === '1px 1px rgb(201, 151, 31)');
  await unpatch();
  await patchState((body) => { if (body.calendar) body.calendar.events.push({ id: 'anv', title: 'Our anniversary', start: '2026-10-24', end: '2026-10-25', allDay: true, location: '', calendarName: 'John' }); });
  await open('/?view=home&now=2026-10-24T09:00:00-05:00');
  ok('anniversary on a game day: gold replaces the team tint, the game tag stays', await ev(`(() => { const d = document.querySelector('.day'); return d.classList.contains('gold') && !d.classList.contains('game') && !!d.querySelector('.gtag'); })()`));
  await unpatch();

  // ---------- weather alerts: a warning is a banner over the week, a watch a header chip
  const alert = (event) => (body) => { if (body.calendar) body.alerts = [{ event, onset: '2026-10-21T07:00:00-05:00', ends: '2026-10-21T08:45:00-05:00' }]; };
  await patchState(alert('Tornado Warning'));
  await open('/?view=home&now=2026-10-21T08:05:00-05:00');
  const wb = JSON.parse(await ev(`JSON.stringify((() => { const b = document.querySelector('.wxb'), r = b.getBoundingClientRect(), box = (s) => document.querySelector(s).getBoundingClientRect(); return { t: b.textContent, fits: b.scrollWidth <= b.clientWidth, between: r.top >= box('.hdr').bottom && r.bottom < box('.week').top, lists: box('.lists').bottom <= 720, over: [...document.querySelectorAll('.day .evs')].filter((e) => e.scrollHeight > e.clientHeight + 1).length }; })())`));
  ok('weather warning: the banner sits between header and week, and nothing overflows', wb.t === 'Tornado warning until 8:45 AMGo to the basement now' && wb.fits && wb.between && wb.lists && wb.over === 0, JSON.stringify(wb));
  await unpatch();
  await patchState(alert('Winter Weather Advisory'));
  await open('/?view=home&now=2026-10-21T08:05:00-05:00');
  ok('weather advisory: a red chip with its time whole, no banner', await ev(`(() => { const c = document.querySelector('.hdr .chip'), t = c.lastChild; return c.classList.contains('wx') && !document.querySelector('.wxb') && t.textContent === 'until 8:45 AM' && t.getBoundingClientRect().right <= c.parentNode.getBoundingClientRect().right; })()`));
  await unpatch();

  // today at its fullest: two games, a warning banner, another event and a long dinner name
  await patchState((body) => { if (!body.calendar) return; alert('Tornado Warning')(body); body.dinner.week['2026-10-21'] = 'Chicken noodle soup with grilled cheese sandwiches';
    for (const [team, h] of [['husker', '13'], ['packer', '18']]) body.calendar.events.push({ id: team, uid: team, title: team + ' game', team, calendarName: team, start: `2026-10-21T${h}:00:00-05:00`, end: `2026-10-21T${h}:59:00-05:00` }); });
  await open('/?view=home&now=2026-10-21T08:05:00-05:00');
  const jam = JSON.parse(await ev(`document.fonts.ready.then(() => { const c = document.querySelector('.day'), r = document.createRange(); r.selectNodeContents(c.querySelector('.moreln')); return JSON.stringify({ games: c.querySelectorAll('.gtags').length, more: c.querySelector('.moreln').textContent, text: Math.round(r.getBoundingClientRect().bottom), dinner: Math.round(c.querySelector('.dinner').getBoundingClientRect().top), name: Math.round(c.querySelector('.dinner div + div').getBoundingClientRect().height) }); })`));
  ok('home: a today card with no room left drops the dinner name to one line, so "+N more" stays readable', jam.games === 2 && /^\+\d+ more$/.test(jam.more) && jam.text <= jam.dinner && jam.name < 25, JSON.stringify(jam));
  await unpatch();

  await patchState((body) => { body.attention = ['Weather alerts not loading']; });
  await open('/?now=2026-10-21T07:30:00-05:00&view=night');
  ok('night: the weather-alert note says to check a weather app', (await ev(`[...document.querySelectorAll('.notes .stale')].map((x) => x.textContent).join()`)) === 'Weather alerts not loading \u00b7 check a weather app');
  await unpatch();

  // the night screen at its fullest: a long warning name, a watch, the trash reminder and two header notes
  for (const [what, onset] of [['in force', '2026-10-21T07:00:00-05:00'], ['starting tomorrow', '2026-10-22T11:00:00-05:00']]) {
    await patchState((body) => { if (!body.calendar) return; body.alerts = [{ event: 'Severe Thunderstorm Warning', onset, ends: '2026-10-22T12:45:00-05:00' }, { event: 'Tornado Watch', onset: '2026-10-21T07:00:00-05:00', ends: '2026-10-21T23:00:00-05:00' }];
      body.headsUp = [{ label: 'Trash tonight', banner: 'Put the trash out tonight' }]; body.attention = ['Google sign-in expired', 'Backup failed']; });
    await open('/?now=2026-10-21T07:30:00-05:00&view=night');
    const nb = JSON.parse(await ev(`JSON.stringify((() => { const b = document.querySelector('.wxb.night'), box = (e) => e.getBoundingClientRect(), c = document.querySelector('.night .card'), col = c.parentNode; return { t: b.textContent, wide: [...b.children].every((e) => box(e).right <= box(b).right - 20), over: Math.round(box(c).bottom - box(document.querySelector('.bottom')).top), card: c.scrollHeight - c.clientHeight, rows: c.querySelectorAll('.nrow').length, trash: !!document.querySelector('.trashn'), watch: [...document.querySelectorAll('.notes .stale')].some((e) => e.textContent.startsWith('Tornado watch')) }; })())`));
    ok('night, warning ' + what + ' with everything else up: the banner is whole, the card clears the bottom row and still shows an event', nb.t.startsWith('Severe thunderstorm warning') && nb.wide && nb.over <= 0 && nb.card <= 1 && nb.rows >= 1 && nb.trash && nb.watch === (what === 'starting tomorrow'), JSON.stringify(nb));
    await unpatch();
  }
  // every fault at once, under a warning, a watch alone (with and without events) and no alert: the card stays above the bottom row
  for (const [what, warn, watch, empty] of [['under a warning', true, true], ['under a watch', false, true], ['under a watch, nothing planned', false, true, true], ['with no alert', false, false]]) {
    await patchState((body) => { if (!body.calendar) return; body.alerts = [warn && { event: 'Severe Thunderstorm Warning', onset: '2026-10-21T07:00:00-05:00', ends: '2026-10-22T12:45:00-05:00' }, watch && { event: 'Tornado Watch', onset: warn ? '2026-10-22T11:00:00-05:00' : '2026-10-21T07:00:00-05:00', ends: '2026-10-22T23:00:00-05:00' }].filter(Boolean); if (empty) body.calendar.events = [];
      body.headsUp = [{ label: 'Trash tonight', banner: 'Put the trash out tonight' }]; body.partial = { calendar: true }; body.stale = { weather: true, calendar: true, lists: true };
      body.attention = ["Can't add or change events here", 'Lists may be behind your phone', 'Weather alerts not loading', 'Saved dinners were lost', "The nightly backup didn't run"]; });
    await open('/?now=2026-10-21T07:30:00-05:00&view=night');
    const all = JSON.parse(await ev(`document.fonts.ready.then(() => { const c = document.querySelector('.night .card'), box = (e) => e.getBoundingClientRect(), top = box(document.querySelector('.bottom')).top; return JSON.stringify({ over: Math.round(box(c).bottom - top), card: c.scrollHeight - c.clientHeight, rows: c.querySelectorAll('.nrow .t').length, notes: document.querySelectorAll('.notes > *').length, col: Math.round(box(c.parentNode).bottom - top) }); })`));
    ok('night, every fault at once ' + what + ': the card clears the bottom row', all.over <= 0 && all.card <= 1 && (empty || all.rows >= 1), JSON.stringify(all));
    await unpatch();
  }
  // three notes stay one per line, a fourth puts them side by side, apart
  for (const n of [3, 4]) {
    await patchState((body) => { body.attention = ['One', 'Two', 'Three', 'Four'].slice(0, n); });
    await open('/?now=2026-10-21T07:30:00-05:00&view=night');
    const [a, b] = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('.notes > *')].slice(0, 2).map((e) => e.getBoundingClientRect()))`));
    ok('night: ' + n + ' notes are ' + (n > 3 ? 'side by side with a gap' : 'one per line'), n > 3 ? b.left - a.right >= 20 : b.top >= a.bottom, JSON.stringify([a.right, b.left, b.top]));
    await unpatch();
  }
  // today's events over: "Coming up" under a warning still shows the next one
  await patchState((body) => { if (!body.calendar) return; alert('Tornado Warning')(body); body.alerts[0].ends = '2026-10-22T02:00:00-05:00'; body.headsUp = [{ label: 'Trash tonight', banner: 'Put the trash out tonight' }]; body.attention = ['Google sign-in expired', 'Backup failed']; });
  await open('/?now=2026-10-21T23:30:00-05:00&view=night');
  const cu = JSON.parse(await ev(`JSON.stringify((() => { const c = document.querySelector('.night .card'), box = (e) => e.getBoundingClientRect(); return { lab: c.querySelector('.lab').textContent, rows: c.querySelectorAll('.nrow .t').length, over: Math.round(box(c).bottom - box(document.querySelector('.bottom')).top), card: c.scrollHeight - c.clientHeight }; })())`));
  ok('night, crowded with today over: the next event still shows, its day and the count in the heading', cu.rows === 1 && cu.lab.startsWith('Tomorrow, ') && cu.over <= 0 && cu.card <= 1, JSON.stringify(cu));
  await unpatch();
  await patchState(alert('Tornado Watch'));
  await open('/?now=2026-10-21T07:30:00-05:00&view=night');
  ok('night watch: a red chip, no banner', await ev(`!!document.querySelector('.night .wxn .chip.wx') && !document.querySelector('.wxb')`));
  await unpatch();

  // a long note beside a countdown takes two lines rather than being cut
  await patchState((body) => { if (!body.calendar) return; body.attention = ["Can't add or change events here"]; body.headsUp = []; body.countdowns = [{ label: 'Thanksgiving', date: '2026-11-15' }]; });
  await open('/?view=home&now=2026-10-31T10:00:00-05:00');
  const note = JSON.parse(await ev(`document.fonts.ready.then(() => { const p = document.querySelector('.warnp'), t = p.querySelector('.t'); return JSON.stringify({ chip: !!p.parentNode.querySelector('.chip'), whole: t.scrollWidth <= t.clientWidth && t.scrollHeight <= t.clientHeight + 2, lines: Math.round(t.getBoundingClientRect().height / 22), inner: t.parentNode.className === 'wi', pill: p.offsetHeight }); })`));
  ok('home: a long problem note beside a chip is whole, on two lines', note.chip && note.whole && note.lines === 2 && note.inner && note.pill <= 60, JSON.stringify(note));
  await ev(`document.querySelector('.warnp .t').textContent = 'A note far too long for two lines of this pill '.repeat(4)`);
  const capped = await ev(`(() => { const t = document.querySelector('.warnp .t'); return [Math.round(t.getBoundingClientRect().height), t.scrollHeight > t.clientHeight + 4]; })()`);
  ok('home: a note too long for two lines is cut at two', capped[0] === 44 && capped[1], JSON.stringify(capped));
  await unpatch();

  // ---------- night layout and idle rules
  await open('/?now=2026-10-21T21:42:00-05:00');
  ok('evening boots into the dark, dimmed night layout', (await ev(`document.getElementById('stage').className`)) === 't-dark dim' &&(await ev(`!!document.querySelector('.bigclock')`)));
  await ev(`document.querySelector('.screen').click()`); await wait(`!!document.querySelector('.week')`, 'full layout');
  ok('tap on night wakes the full layout, still dark, no longer dimmed', (await ev(`!!document.querySelector('.week')`)) && (await ev(`document.getElementById('stage').className`)) === 't-dark');
  await open('/?idle=2&sheet=event');
  ok('an event sheet opens', (await ev(`!!document.querySelector('.scrim')`)));
  await sleep(4500);
  ok('an event sheet closes itself after the idle time', (await ev(`!document.querySelector('.scrim')`)));

  // ---------- typing is not thrown away after the normal idle time
  await open('/?view=keyboard&list=groceries&text=Mom');
  for (const k of ["'", 's']) await clickText(k, '.key');
  await ev(`document.querySelector('.key[aria-label="Space"]').click()`);
  for (const k of ['r', 'e', '-', 'o']) await clickText(k, '.key');
  ok("keyboard: apostrophe and hyphen on the letters layer", (await ev(`document.querySelector('.field .txt').textContent`)) === "Mom's re-o");
  ok('keyboard: Backspace key draws the rounded tag with a centered x', (await ev(`document.querySelector('.key[aria-label="Backspace"] path').getAttribute('d')`)) === 'M9 5h11a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9l-6-7zM12 9.5l5 5M17 9.5l-5 5');
  { // the caret: tap the text to place it, slide on the space bar to move it (real mouse events, so pointer capture works)
    const mouse = async (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    const tap = async (x, y) => { await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y); };
    const field = () => ev(`(() => { const t = document.querySelector('.field .txt'); return [...t.childNodes].map((n) => n.classList.contains('caret') ? '|' : n.textContent).join(''); })()`);
    const chAt = (i) => ev(`(() => { const r = document.querySelectorAll('.field .ch')[${i}].getBoundingClientRect(); return [r.left, r.top + r.height / 2]; })()`);
    await open('/?view=keyboard&list=groceries&text=Milk');
    ok('keyboard: the caret starts at the end', (await field()) === 'Milk|');
    const [lx, ly] = await chAt(2); await tap(lx + 2, ly); await wait(`!document.querySelector('.field .txt').lastElementChild.classList.contains('caret')`, 'caret moved');
    ok('keyboard: tapping the text puts the caret in the nearest gap', (await field()) === 'Mi|lk');
    await clickText('x', '.key');
    ok('keyboard: typing inserts at the caret', (await field()) === 'Mix|lk');
    await ev(`document.querySelector('.key[aria-label="Backspace"]').click()`);
    ok('keyboard: Backspace deletes the letter before the caret', (await field()) === 'Mi|lk');
    const sp = await ev(`(() => { const r = document.querySelector('.key.space').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    await mouse('mousePressed', sp[0], sp[1]);
    for (let dx = 10; dx <= 45; dx += 5) await mouse('mouseMoved', sp[0] - dx, sp[1]);
    ok('keyboard: sliding on the space bar says so and hides the letters', await ev(`document.querySelector('.kbd').classList.contains('drag') && /Slide to move the cursor/.test(document.querySelector('.key.space').textContent)`));
    await mouse('mouseMoved', sp[0] + 600, sp[1] - 200); // past the end, and off the key: the slide keeps going
    await mouse('mouseReleased', sp[0] + 600, sp[1] - 200); await wait(`!document.querySelector('.kbd').classList.contains('drag')`, 'slide ended');
    ok('keyboard: a slide stops at the end and types no space', (await field()) === 'Milk|');
    await mouse('mousePressed', sp[0], sp[1]);
    for (let dx = 10; dx <= 65; dx += 5) await mouse('mouseMoved', sp[0] - dx, sp[1]);
    await mouse('mouseReleased', sp[0] - 65, sp[1]); await wait(`!document.querySelector('.kbd').classList.contains('drag')`, 'slide ended');
    ok('keyboard: sliding left moves the caret one letter each 20 px', (await field()) === 'M|ilk', await field());
    await tap(sp[0], sp[1]); await sleep(200);
    ok('keyboard: a tap on the space bar still types a space at the caret', (await field()) === 'M |ilk', await field());
    await tap(sp[0], sp[1]); await sleep(200);
    ok('keyboard: no double space', (await field()) === 'M |ilk');
    await clickText('i', '.key'); // 'M i|ilk': a space would be allowed here
    await mouse('mousePressed', sp[0], sp[1]);
    await ev(`document.querySelector('.key.space').dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }))`); // as when the system takes the press
    await mouse('mouseReleased', sp[0], sp[1]); await sleep(200);
    ok('keyboard: a cancelled press on the space bar types nothing', (await field()) === 'M i|ilk', await field());
    const [x0, y0] = await chAt(1); await tap(x0 + 2, y0); await wait(`document.querySelector('.field .txt').childNodes[1].classList.contains('caret')`, 'caret before the space');
    await tap(sp[0], sp[1]); await sleep(200);
    ok('keyboard: no space next to a space on the right of the caret either', (await field()) === 'M| iilk', await field());
    await mouse('mousePressed', sp[0], sp[1]);
    for (let dx = 10; dx <= 400; dx += 10) await mouse('mouseMoved', sp[0] - dx, sp[1]);
    await mouse('mouseReleased', sp[0] - 400, sp[1]); await wait(`!document.querySelector('.kbd').classList.contains('drag')`, 'slide ended');
    ok('keyboard: a slide far left stops at the start', (await field()) === '|M iilk', await field());
    await ev(`document.querySelector('.key[aria-label="Backspace"]').click()`);
    ok('keyboard: Backspace at the start does nothing', (await field()) === '|M iilk', await field());
    await tap(sp[0], sp[1]); await sleep(200);
    ok('keyboard: no space at the start', (await field()) === '|M iilk', await field());
    await clickText('x', '.key');
    ok('keyboard: typing after a slide far left lands at the start (the slide stopped at 0, not below)', (await field()) === 'x|M iilk', await field());
    await ev(`document.querySelector('[aria-label="Clear"]').click()`); await clickText('O', '.key');
    ok('keyboard: Clear puts the caret back at the end', (await field()) === 'O|', await field());
    // an add refused by the server's limit, then the keyboard again: its message stays for a minute, clear of every key
    await ev(`(() => { const X = XMLHttpRequest.prototype, o = X.open, s = X.send;
      X.open = function (m, u) { this.m = m; return o.apply(this, arguments); };
      X.send = function (b) { if (this.m !== 'POST') return s.call(this, b); Object.defineProperty(this, 'status', { value: 429 }); Object.defineProperty(this, 'responseText', { value: '{"error":"x"}' }); setTimeout(() => this.onload(), 0); }; })()`);
    await clickText('Add', '.key.go'); await wait(`[...document.querySelectorAll('.toast')].some((t) => /Too many/.test(t.textContent))`, 'limit message');
    await clickText('Add item', 'button'); await wait(`!!document.querySelector('.kbd')`, 'keyboard');
    const clear = () => ev(`(() => { const t = [...document.querySelectorAll('.toast')].map((x) => x.getBoundingClientRect()), k = document.querySelector('.kbd').getBoundingClientRect(); return t.length > 0 && t.every((r) => r.top >= 0 && r.bottom <= k.top); })()`);
    ok('keyboard: messages stay clear of the keys', await clear());
    await until(() => ev(`document.querySelectorAll('.toast').length === 1`), 8000, 'only the limit message left');
    ok('keyboard: the limit message alone is clear of the keys, the text field and Cancel', (await clear()) && await ev(`(() => { const t = document.querySelector('.toast').getBoundingClientRect(), hit = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top; }; return !hit('.field') && !hit('.hdr .btn'); })()`),
      await ev(`JSON.stringify(['.toast', '.field', '.hdr .btn'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [s, r.left, r.top, r.right, r.bottom]; }))`));
    await open('/?view=keyboard&list=groceries&text=' + encodeURIComponent('WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW'));
    const inView = () => ev(`(() => { const t = document.querySelector('.field .txt').getBoundingClientRect(), el = document.querySelector('.field .caret'), c = el.getBoundingClientRect(); return el.offsetWidth === 3 && c.left >= t.left - 1 && c.right <= t.right + 1; })()`);
    ok('keyboard: in text wider than the field the caret at the end is in view', await inView());
    const fullNote = () => ev(`(() => { const n = document.querySelector('.field [role=status]'); if (!n) return ''; const r = n.getBoundingClientRect(), c = document.querySelector('[aria-label="Clear"]').getBoundingClientRect(); return n.textContent + (r.width > 0 && r.right <= c.left + 1 ? '' : ' (hidden)'); })()`);
    ok('keyboard: no note while nothing was refused', (await fullNote()) === '');
    await clickText('a', '.key');
    ok('keyboard: a letter past 60 says why nothing is typed, and the caret stays in view', (await fullNote()) === '60 letters is the most' && (await field()).length === 61 && await inView(), await fullNote());
    await ev(`document.querySelector('.key[aria-label="Backspace"]').click()`);
    ok('keyboard: the note goes once there is room again', (await fullNote()) === '');
    await clickText('W', '.key'); if ((await field()).length !== 61) await clickText('w', '.key'); // back to 60 for the slides below
    const sr = await ev(`(() => { const r = document.querySelector('.key.space').getBoundingClientRect(); return [r.right - 10, r.top + r.height / 2]; })()`);
    await mouse('mousePressed', sr[0], sr[1]);
    for (let x = sr[0] - 10; x >= 5; x -= 10) await mouse('mouseMoved', x, sr[1]); // part way: about 44 letters back, off the key's left end
    ok('keyboard: and still in view part way through a slide', await inView(), await field());
    await mouse('mouseReleased', 5, sr[1]); await wait(`!document.querySelector('.kbd').classList.contains('drag')`, 'slide ended');
    ok('keyboard: still in view after the slide ends (redraw)', await inView());
    await mouse('mousePressed', sp[0], sp[1]);
    for (let dx = 10; dx <= 600; dx += 10) await mouse('mouseMoved', sp[0] - dx, sp[1]);
    await mouse('mouseReleased', sp[0] - 600, sp[1]); await wait(`!document.querySelector('.kbd').classList.contains('drag')`, 'slide ended');
    await open('/?view=keyboard&list=groceries&text=' + encodeURIComponent('Pie 🍰'));
    await ev(`document.querySelector('.key[aria-label="Backspace"]').click()`);
    ok('keyboard: an emoji is one letter to the caret and Backspace', (await field()) === 'Pie |', await field());
  }
  { // fast typing: the next finger lands before the last one lifts (real touches; the browser sends no click for either)
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    const touch = (type, pts) => send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    const at = (label, id) => ev(`(() => { const b = [...document.querySelectorAll('.key')].find((x) => x.textContent === ${JSON.stringify(label)} || x.getAttribute('aria-label') === ${JSON.stringify(label)}); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, id: ${id} }; })()`);
    const roll = async (a, b) => { const p = await at(a, 0); await touch('touchStart', [p]); const q = await at(b, 1); await touch('touchStart', [p, q]); await touch('touchMove', [p]); /* b lifts: CDP takes a missing point as lifted */ await touch('touchEnd', []); await sleep(200); };
    const tap = async (a) => { await touch('touchStart', [await at(a, 0)]); await sleep(40); await touch('touchEnd', []); await sleep(200); };
    const text = () => ev(`document.querySelector('.field .txt').textContent`);
    // polls every 2 s here, not 60, for the last check. All on one page: headless Chrome drops touches on a second page load
    const fast = (await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const s = window.setInterval; window.setInterval = (f, ms) => s(f, ms === 60000 ? 2000 : ms); })()` })).result.identifier;
    await open('/?idle=2&view=keyboard&list=groceries&text=M');
    await roll('i', 'l');
    ok('keyboard: overlapping taps type both letters, in order', (await text()) === 'Mil', await text());
    await tap('k');
    ok('keyboard: a plain tap types one letter, not two', (await text()) === 'Milk', await text());
    await roll('Space', 'a');
    ok('keyboard: a letter tapped while the space bar is still down comes after its space', (await text()) === 'Milk a', await text());
    await roll('b', 'Backspace');
    ok('keyboard: Backspace overlapping a letter deletes that letter', (await text()) === 'Milk a', await text());
    await roll('Space', 'Backspace');
    ok('keyboard: Backspace tapped while the space bar is still down takes that space, not the letter before', (await text()) === 'Milk a', await text());
    await tap('123'); await tap('7');
    ok('keyboard: the 123 key switches once a tap, and digits type', (await text()) === 'Milk a7', await text());
    await tap('ABC'); await tap('Shift'); await tap('B');
    ok('keyboard: Shift switches once a tap', (await text()) === 'Milk a7B', await text());
    { // a cursor slide in progress: a second finger on a letter types nothing
      const p = await at('Space', 0); await touch('touchStart', [p]); await touch('touchMove', [{ ...p, x: p.x - 45 }]);
      const q = await at('e', 1); await touch('touchStart', [{ ...p, x: p.x - 45 }, q]); await touch('touchEnd', []); await sleep(200);
      ok('keyboard: a letter touched during a cursor slide types nothing', (await text()) === 'Milk a7B', await text());
    }
    await roll('Space', 'Backspace'); // the redraw after a slide leaves the caret two letters back: put it at the end again
    await ev(`document.querySelector('.field').dispatchEvent(new MouseEvent('click', { clientX: 1200, bubbles: true }))`);
    for (const t = Date.now(); Date.now() - t < 6800;) await roll('x', 'Backspace'); // longer than this page's 6 s idle limit, with no click or touch reaching the document
    ok('keyboard: overlapping typing counts as using the screen', (await ev(`!!document.querySelector('.kbd')`)) && (await text()) === 'Milk a7B');
    // the last keys pressed left the page while touched, so nothing told the document the fingers are up: the page must still know
    await roll('Space', 'c');
    ok('keyboard: overlapping space and letter, then nobody touches it', (await text()) === 'Milk a7B c', await text());
    await wait(`!!document.querySelector('.week')`, 'home after the idle time');
    const r = await ev(`+document.getElementById('stage').dataset.read`);
    ok('keyboard: after overlapping taps the abandoned page still draws new data', await drawnAfter(r).catch((e) => { if (died) throw e; return false; }));
    await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: fast });
    { // Add: by itself, while a thumb is still on the last letter, and a finger that only rolls onto it
      const toKeyboard = async () => { await ev(`document.querySelector('.addbtn').click()`); await wait(`!!document.querySelector('.kbd')`, 'keyboard again'); };
      const rows = (n) => ev(`[...document.querySelectorAll('.lrow .name')].filter((x) => x.textContent === ${JSON.stringify(n)}).length`);
      const onList = () => ev(`!!document.querySelector('.addbtn') && !document.querySelector('.kbd') && !document.querySelector('.sheet')`);
      await ev(`document.querySelector('.lhead').click()`); await wait(`!!document.querySelector('.addbtn')`, 'list'); await toKeyboard();
      await tap('Z'); await tap('q'); await tap('Add'); await sleep(400);
      ok('keyboard: one finger on Add adds once, and nothing on the list is tapped by the way', (await rows('Zq')) === 1 && (await onList()));
      await toKeyboard(); await tap('Q'); await tap('z');
      const p = await at('j', 0); await touch('touchStart', [p]); const q = await at('Add', 1); await touch('touchStart', [p, q]); await sleep(40); await touch('touchEnd', [q]); await sleep(400); // Add lifts, the letter stays down
      ok('keyboard: Add tapped while a letter is still held adds the item, once', (await rows('Qzj')) === 1 && (await onList()), 'rows ' + (await rows('Qzj')));
      await touch('touchEnd', []); await sleep(200);
      await toKeyboard(); await tap('X');
      const h2 = await at('a', 0); await touch('touchStart', [h2]);
      const dot = await ev(`(() => { const r = document.querySelector('.key.go').previousElementSibling.getBoundingClientRect(); return { x: r.right - 2, y: r.top + r.height / 2, id: 1 }; })()`);
      await touch('touchStart', [h2, dot]); await touch('touchMove', [h2, { ...dot, x: dot.x + 13 }]); await touch('touchEnd', [{ ...dot, x: dot.x + 13 }]); await sleep(300); await touch('touchEnd', []); await sleep(200);
      const after = await ev(`(document.querySelector('.field .txt') || {}).textContent || 'the keyboard closed'`);
      ok('keyboard: a finger rolling off a key onto Add does not add', after === 'Xa.', after);
      const s0 = await at('Space', 0); await touch('touchStart', [s0]); const s1 = { ...s0, x: s0.x - 45 }; await touch('touchMove', [s1]); await sleep(100);
      const add = await at('Add', 1); await touch('touchStart', [s1, add]); await sleep(40); await touch('touchEnd', [add]); await sleep(300);
      ok('keyboard: Add does nothing while a finger is sliding the cursor', await ev(`!!document.querySelector('.kbd.drag')`));
      await touch('touchEnd', []); await sleep(200);
    }
    await send('Emulation.setTouchEmulationEnabled', { enabled: false });
  }
  await open('/?idle=2&view=keyboard&list=groceries&text=Mil');
  await sleep(3500); // past the 2 s idle limit of other views, inside the keyboard's 3x
  ok('keyboard: a typed draft survives the normal idle time', (await ev(`!!document.querySelector('.kbd') && document.querySelector('.field .txt').textContent === 'Mil'`)));
  await sleep(4500); // beyond 3x: someone really left
  ok('keyboard: an abandoned draft is dropped after a longer idle time', (await ev(`!document.querySelector('.kbd') && !!document.querySelector('.week')`)));
  await open('/?idle=2&view=keyboard&list=todos&text=Mil');
  await ev(`document.querySelector('.pickday').click()`); await wait(`!!document.querySelector('.scrim')`, 'due-date picker');
  await sleep(3500);
  ok('keyboard: the due-date picker survives the normal idle time', (await ev(`!!document.querySelector('.scrim') && !!document.querySelector('.kbd')`)));
  await sleep(4500);
  ok('keyboard: an abandoned due-date picker is dropped with the draft', (await ev(`!document.querySelector('.scrim') && !document.querySelector('.kbd') && !!document.querySelector('.week')`)));

  // ---------- person filter: pick on home, "Name ✕" clears, a forgotten pick clears itself
  {
    const who = () => ev(`(() => { const b = document.querySelector('.hdr .who'); return b && { text: b.textContent, label: b.getAttribute('aria-label'), w: Math.round(b.getBoundingClientRect().width), h: Math.round(b.getBoundingClientRect().height) }; })()`);
    const stripes = () => ev(`[1, 2].map((i) => document.querySelectorAll('.week .evb.pp[style*="--p' + i + ')"]').length)`);
    const pickJohn = async () => { await ev(`document.querySelector('.hdr .who').click()`); await wait(`!!document.querySelector('.sheet.whos')`, 'picker'); await sleep(350); await clickText('John', '.whos .mopt'); };
    await open('/?view=home');
    const all = await stripes(), btn = await who();
    ok('person: home has a 148x56 "Everyone" button, and both people have events', btn.text === 'Everyone▾' && btn.label === 'Whose schedule' && btn.w === 148 && btn.h === 56 && all[0] > 0 && all[1] > 0, JSON.stringify([btn, all]));
    await ev(`document.querySelector('.hdr .who').click()`); await wait(`!!document.querySelector('.sheet.whos')`, 'picker'); await sleep(350);
    ok('person: the picker offers Everyone, John and Mary (not Family), each at least 56 px high', (await ev(`[...document.querySelectorAll('.whos .mopt')].map((b) => b.textContent + (b.getBoundingClientRect().height >= 55.5 ? '' : ' small')).join()`)) === 'Everyone,John,Mary');
    await clickText('John', '.whos .mopt');
    const one = await stripes(), on = await who();
    ok('person: John picked hides only Mary, and the button reads "John ✕" in John\'s color, focused', one[0] === all[0] && one[1] === 0 && on.text === 'John✕' && on.w === 148 && (await ev(`getComputedStyle(document.querySelector('.hdr .who')).color === 'rgb(255, 255, 255)'`)) && (await ev(`!document.querySelector('.scrim') && document.activeElement.classList.contains('who') && getComputedStyle(document.activeElement).backgroundColor === 'rgb(0, 131, 143)'`)), JSON.stringify([one, on]));
    await ev(`document.querySelector('.day .hd').click()`); await wait(`!!document.querySelector('.tl, .timeline, .dayv') || !document.querySelector('.week')`, 'day view');
    ok('person: the Day view still shows the other person\'s events', (await ev(`[...document.querySelectorAll('button, .adc')].some((e) => /Lunch with Mom|Dentist/.test(e.textContent))`)));
    await ev(`[...document.querySelectorAll('button')].find((b) => /Back/.test(b.textContent)).click()`); await wait(`!!document.querySelector('.week')`, 'back home');
    ok('person: the pick survives a trip to the Day view', (await who()).text === 'John✕');
    await ev(`document.querySelector('.hdr .who').click()`);
    ok('person: a tap on "John ✕" shows everyone again', (await who()).text === 'Everyone▾' && (await stripes())[1] === all[1]);
    for (const theme of ['light', 'dark']) {
      await open('/?view=home&idle=2&theme=' + theme); await pickJohn();
      await sleep(4500);
      if (theme === 'dark') { ok('person: in dark an idle pick is dropped on the way to the night screen', (await ev(`!!document.querySelector('.bigclock')`))); await ev(`document.querySelector('.night').click()`); await wait(`!!document.querySelector('.week')`, 'woken'); }
      ok(`person: an idle pick clears itself (${theme})`, (await who()).text === 'Everyone▾');
    }
    await patchState((body) => { if (body.calendar) body.calendar.events.push({ id: 'e2e-anniv', title: 'Our anniversary', calendarName: 'Mary', allDay: true, start: '2026-10-21', end: '2026-10-22' }); });
    await open('/?view=home'); await pickJohn();
    ok('person: an anniversary on the other calendar still turns today gold', (await ev(`!!document.querySelector('.day.today.gold')`)));
    await unpatch();
    await open('/?view=home&idle=2'); await pickJohn();
    await ev(`document.querySelector('.lhead').click()`); await wait(`!!document.querySelector('.addbtn')`, 'list');
    await ev(`document.querySelector('.addbtn').click()`); await wait(`!!document.querySelector('.kbd')`, 'keyboard');
    await sleep(3500); // past 1x the idle time, inside the keyboard's 3x
    await clickText('Cancel'); await wait(`!document.querySelector('.kbd')`, 'keyboard closed');
    await clickText('Back'); await ev(`(document.querySelector('.week') || [...document.querySelectorAll('button')].find((b) => /Back|Home/.test(b.textContent)).click())`); await wait(`!!document.querySelector('.week')`, 'home again');
    ok('person: typing keeps the pick for the keyboard\'s longer idle time', (await who()).text === 'John✕');
    // adding while filtered: "Who" starts on the pick, Cancel keeps it, a save for someone else drops it
    const addToday = async () => { await ev(`document.querySelector('.day .hd').click()`); await wait(`!!document.querySelector('.tl')`, 'day view'); await clickText('Add event', '.act'); await wait(`!!document.querySelector('.sheet .input')`, 'add sheet'); await sleep(350); };
    const picked = () => ev(`[...document.querySelectorAll('.sheet .sel')].map((b) => b.textContent).filter((t) => /^(Family|John|Mary)$/.test(t)).join()`);
    const goHome = async () => { await ev(`[...document.querySelectorAll('button')].find((b) => /Back/.test(b.textContent)).click()`); await wait(`!!document.querySelector('.week')`, 'back home'); };
    await open('/?view=home'); await pickJohn(); await addToday();
    const first = await picked();
    await clickText('Cancel', '.sheet .act'); await goHome();
    ok('person: a new event starts on the picked person, and Cancel keeps the pick', first === 'John' && (await who()).text === 'John✕', first);
    await addToday(); await clickText('Mary', '.sheet button'); await clickText('Type a name…', '.sheet .input'); await wait(`!!document.querySelector('.kbd')`, 'keyboard');
    await ev(`document.querySelector('.kbd .key').click()`); await clickText('Done'); await wait(`!!document.querySelector('.sheet .act')`, 'sheet again');
    await clickText('Save', '.sheet .act'); await wait(`!document.querySelector('.sheet')`, 'saved'); await goHome();
    ok('person: saving for someone else drops the pick, so the event shows', (await who()).text === 'Everyone▾');
    const made = await until(async () => (await (await fetch(base + '/api/calendar?from=2026-10-19&to=2026-10-25')).json()).events.find((e) => e.title === 'Q' && e.uid), 10000, 'saved event');
    await fetch(base + '/api/events', { method: 'DELETE', headers: { 'content-type': 'application/json', 'x-dashboard': '1' }, body: JSON.stringify({ calendar: made.calendarName, title: 'Q', uid: made.uid, rid: null, scope: null }) });
    // Month keeps the pick: filtered cells and counts in a 6-row month, cleared from its own header
    const cells = () => ev(`[...document.querySelectorAll('.cell')].map((c) => c.getAttribute('aria-label')).join('|')`);
    const toMonth = async () => { await tapMenu(); await clickText('Month', '.mopt'); await wait(`[...document.querySelectorAll('.cell')].some((c) => / events?$/.test(c.getAttribute('aria-label')))`, 'month events'); };
    const day = (a) => a.split('|').find((x) => x.startsWith('Saturday, August 15'));
    await patchState((body) => { if (body.events) { body.events = body.events.filter((e) => !String(e.start).startsWith('2026-08-15')).concat(['John', 'Mary', 'Mary'].map((who, i) => ({ id: 'e2e-six' + i, title: 'Six ' + i, calendarName: who, allDay: true, start: '2026-08-15', end: '2026-08-16' }))); body.partial = true; } }, '*api/calendar*');
    const back2 = async () => { for (let i = 0; i < 2; i++) await ev(`document.querySelector('[aria-label="Previous month"]').click()`); await wait(`/August 15, \\d events?/.test([...document.querySelectorAll('.cell')].map((c) => c.getAttribute('aria-label')).join('|'))`, 'August events'); };
    await open('/?view=month'); await back2();
    const everyone = await cells();
    ok('person: an unfiltered month has no person button', (await who()) === null && / 3 events/.test(day(everyone)), day(everyone));
    await open('/?view=home'); await pickJohn(); await toMonth(); await back2();
    ok('person: Month keeps the pick, filtered, with a "John ✕" button and no clipping with a load warning', (await who()).text === 'John✕' && / 1 event$/.test(day(await cells())) && (await ev(`!!document.querySelector('.hdr .stale') && document.querySelector('.hdr .clock').getBoundingClientRect().right <= document.querySelector('.hdr').getBoundingClientRect().right + 0.5 && document.querySelector('.hdr').scrollWidth <= document.querySelector('.hdr').clientWidth`)), day(await cells()));
    const wide = await ev(`(() => { const hd = document.querySelector('.hdr'); hd.querySelector('h1').textContent = 'September 2027'; hd.querySelector('.stale').textContent = 'Calendar not loading';
      const c = hd.querySelector('.clock').getBoundingClientRect(), r = hd.getBoundingClientRect(); return [hd.scrollWidth - hd.clientWidth, Math.round(c.right - r.right), c.height, hd.querySelector('.stale').getBoundingClientRect().height]; })()`);
    ok('person: the widest Month header (longest month, This month, load warning) keeps the clock on screen, the warning on two lines at most', wide[0] <= 0 && wide[1] <= 0 && wide[3] <= 44, JSON.stringify(wide));
    if (process.env.SHOT) (await import('node:fs')).writeFileSync(process.env.SHOT, Buffer.from((await send('Page.captureScreenshot')).result.data, 'base64'));
    await ev(`document.querySelector('.hdr .who').click()`);
    ok('person: a tap on "John ✕" in Month shows everyone, drops the button, focuses Back', / 3 events/.test(day(await cells())) && (await who()) === null && (await ev(`document.activeElement.textContent.trim() === 'Back'`)), day(await cells()));
    await open('/?view=home&idle=2'); await pickJohn(); await toMonth();
    await ev(`[...document.querySelectorAll('.cell')].find((c) => / events?$/.test(c.getAttribute('aria-label'))).click()`); await wait(`!!document.querySelector('.tl')`, 'day view');
    await sleep(4500);
    await toMonth(); await back2();
    ok('person: after Month > Day > idle clear the month shows everyone', (await who()) === null && / 3 events$/.test(day(await cells())), day(await cells()));
    await unpatch();
    await patchState((body) => { const d = body.profile || body; if (d.people) d.people = d.people.slice(0, 2); }, '*api/display*');
    await open('/?view=home');
    ok('person: no button with only one person besides Family', (await who()) === null);
    await unpatch();
  }

  // ---------- to-dos due soon: home moves dated ones into its two rows, soonest first, with a tag; the night screen names it (today is Oct 21)
  {
    const todos = (items) => patchState((body) => { if (body.lists) body.lists.todos.items = items.map(([content, due], i) => ({ id: 'e2e-due' + i, content, checked: false, due })); });
    const rows = () => ev(`[...document.querySelectorAll('.mini.one .btn')].map((b) => [b.querySelector('.txt').textContent, (b.querySelector('.duetag') || {}).textContent || '', b.getBoundingClientRect().height >= 55.5 && b.getBoundingClientRect().bottom <= b.closest('.lcard').getBoundingClientRect().bottom + 0.5 && b.querySelector('.txt').scrollWidth <= b.querySelector('.txt').clientWidth])`);
    const box = () => ev(`(() => { const c = [...document.querySelectorAll('.bottom .card')].find((x) => x.textContent.startsWith('To do')); return c.querySelector('.lab2').textContent + ' | ' + c.querySelector('.v').textContent; })()`);
    for (const [name, items, home, night] of [
      ['overdue and today', [['Someday', null], ['Return the package', '2026-10-22'], ['Call the vet', '2026-10-21'], ['Renew library books', '2026-10-19']], [['Renew library books', 'Overdue', true], ['Call the vet', 'Today', true]], 'To do · due today | 2 to-dos'],
      ['only tomorrow', [['Schedule oil change', '2026-10-25'], ['Return the package', '2026-10-22']], [['Return the package', 'Tomorrow', true], ['Schedule oil change', 'Sun', true]], 'To do · due tomorrow | Return the package'],
      ['only overdue', [['Renew library books', '2026-10-19']], [['Renew library books', 'Overdue', true]], 'To do · overdue | Renew library books'],
      ['nothing soon', [['Someday', null], ['Renew passport', '2026-11-20'], ['Schedule oil change', '2026-10-25']], [['Schedule oil change', 'Sun', true], ['Renew passport', 'Nov 20', true]], 'To do | 3 open'],
    ]) {
      await todos(items);
      await open('/?view=home');
      const got = await rows();
      ok(`to-do due (${name}): home shows it first, tagged, whole, inside the card`, JSON.stringify(got) === JSON.stringify(home), JSON.stringify(got));
      const looks = await ev(`[(document.querySelector('.mini.one').parentNode.querySelector('.lhead span + span') || {}).textContent, [...document.querySelectorAll('.duetag')].map((t) => t.classList.contains('now') ? 'red' : 'soft').join(), document.querySelectorAll('.lcard .mini:not(.one) .btn').length].join('|')`);
      const want = [items.length > 2 ? '+' + (items.length - 2) + ' more ›' : 'Open ›', home.filter((r) => r[1]).map((r) => (/^(Overdue|Today|Tomorrow)$/.test(r[1]) ? 'red' : 'soft')).join(), 4].join('|');
      ok(`to-do due (${name}): the "more" count, tag colors, Groceries still four`, looks === want, looks);
      await open('/?view=night&theme=dark');
      ok(`to-do due (${name}): the night box`, (await box()) === night, await box());
      const cls = await ev(`(document.querySelector('.bottom .lab2 b') || {}).className || ''`);
      ok(`to-do due (${name}): amber for anything due by tomorrow`, cls === (night.startsWith('To do |') ? '' : 'duenow'), cls);
      await unpatch();
    }
    // sections order the list before dates do: the due rows still come soonest first; a checked one never counts
    await patchState((body) => { if (body.lists) Object.assign(body.lists.todos, { sections: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], items: [['Later', '2026-10-22', 'a'], ['Sooner', '2026-10-21', 'b'], ['Done already', '2026-10-21', 'a', true]].map(([content, due, sectionId, checked], i) => ({ id: 'e2e-sec' + i, content, due, sectionId, checked: !!checked })) }); });
    await open('/?view=home');
    const order = (await rows()).map((r) => r[0]).join();
    await open('/?view=night&theme=dark');
    ok('to-do due: soonest first across sections, checked ones left out', order === 'Sooner,Later' && (await box()) === 'To do · due today | Sooner', order + ' / ' + (await box()));
    await unpatch();
  }

  // ---------- header chip: one only, whole in the real header; in a narrower slot the countdown ends in "…"
  await open('/?view=home&game=husker');
  ok('header chip: one chip, not cut off beside the logo and season picture', (await ev(`(() => { const c = document.querySelectorAll('.hdr .chip'); return c.length === 1 && c[0].scrollWidth <= c[0].clientWidth; })()`)));
  ok('header chip: in a narrow slot the countdown ends in an ellipsis inside the slot', (await ev(`(() => { const s = document.querySelector('.hdr .hs'); s.style.flex = '0 0 200px'; const c = s.querySelector('.chip.soft'); if (!c) return false; return /in \\d+ days$/.test(c.textContent) && c.scrollWidth > c.clientWidth && getComputedStyle(c).textOverflow === 'ellipsis' && c.getBoundingClientRect().right <= s.getBoundingClientRect().right + 0.5; })()`)));

  // the fullest home header: holiday picture, game logo, a long problem note and the longest watch. The pill gives way to its dot.
  await patchState((body) => { if (!body.calendar) return; body.alerts = [{ event: 'Severe Thunderstorm Watch', onset: '2026-10-21T07:00:00-05:00', ends: '2026-10-22T12:30:00-05:00' }]; body.attention = ["Can't add or change events here"]; });
  await open('/?view=home&game=husker&season=christmas&now=2026-10-21T12:05:00-05:00');
  const crowd = await ev(`(() => { const s = document.querySelector('.hdr .hs'); if (!s.querySelector('.glogo')) { const l = document.createElement('span'); l.className = 'glogo hl'; l.style.flex = 'none'; s.insertBefore(l, s.querySelector('.chip')); } // CI has no team logo files
    const p = s.querySelector('.warnp'), r = p.getBoundingClientRect(), c = s.querySelector('.chip.wx'), nt = c.querySelector('.nt'), clock = document.querySelector('.hdr .clock').getBoundingClientRect();
    const t = c.lastChild; return { who: !!document.querySelector('.hdr .who'), time: t.textContent, lines: t.getBoundingClientRect().top >= nt.getBoundingClientRect().bottom - 1, tall: c.getBoundingClientRect().height <= 60, season: !!document.querySelector('.hdr .season'), dot: Math.round(r.width) + 'x' + Math.round(r.height), label: p.getAttribute('aria-label'), name: nt.textContent, cut: nt.scrollWidth > nt.clientWidth, inSlot: c.getBoundingClientRect().right <= s.getBoundingClientRect().right + 0.5, clock: clock.right <= 1280 }; })()`);
  ok('crowded header: the pill is a 56px dot, the watch keeps its name and time on two lines, the clock stays on screen', crowd.who && crowd.lines && crowd.tall && crowd.time === 'until Thu 12:30 PM' && crowd.season && crowd.dot === '56x56' && crowd.label === "Can't add or change events here" && crowd.name === 'Severe thunderstorm watch' && !crowd.cut && crowd.inSlot && crowd.clock, JSON.stringify(crowd));
  await ev(`document.querySelector('.hdr .warnp').click()`); await wait(`!!document.querySelector('.sheet .prob')`, 'problems sheet');
  ok('crowded header: the dot opens the same sheet', (await ev(`document.querySelector('.sheet .prob b').textContent`)) === "Can't add or change events here");
  await unpatch();

  // ---------- problems: every note in one red pill on home, listed in a sheet, and all under the date at night
  // 430 px is the narrowest real slot (season picture); the stand-in logo is there because CI has no team logo files
  const squeeze = `(() => { const s = document.querySelector('.hdr .hs'); s.style.flex = '0 0 430px'; if (!s.querySelector('.glogo')) { const l = document.createElement('span'); l.className = 'glogo hl'; s.insertBefore(l, s.querySelector('.chip')); l.style.flex = 'none'; } const p = s.querySelector('.warnp'), t = p.querySelector('.t'), c = s.querySelector('.chip'), edge = s.getBoundingClientRect().right + 0.5; return { chip: c.textContent, whole: c.scrollWidth <= c.clientWidth && c.getBoundingClientRect().right <= edge, time: c.lastElementChild ? c.lastElementChild.getBoundingClientRect().right <= edge : null, cut: t.scrollHeight > t.clientHeight + 4 || t.scrollWidth > t.clientWidth, pill: Math.round(p.getBoundingClientRect().width), arrow: p.querySelector('.wi').lastElementChild.getBoundingClientRect().right <= p.getBoundingClientRect().right }; })()`;
  await patchState((body) => { body.attention = ["Can't add or change events here"]; });
  await open('/?view=home');
  let sq = await ev(squeeze);
  ok('header chip: beside a long problem note the countdown stays whole and the note is cut, keeping its "›"', sq.whole && sq.cut && sq.pill >= 120 && sq.arrow, JSON.stringify(sq));
  await open('/?view=home&now=2026-10-21T11:35:00-05:00');
  sq = await ev(squeeze);
  ok('header chip: beside a long problem note the next-up chip keeps its time', sq.chip === 'Dentistin 40 min' && sq.time && sq.pill >= 120 && sq.arrow, JSON.stringify(sq));
  const longTitle = (body) => { body.calendar.events.forEach((x) => { if (x.title === 'Dentist') x.title = 'Dentist appointment across town with both kids'; }); };
  await patchState((body) => { longTitle(body); body.attention = ["Can't add or change events here"]; });
  await open('/?view=home&now=2026-10-21T11:35:00-05:00');
  sq = await ev(squeeze);
  ok('header chip: with a long title the next-up chip still keeps its time, and the note keeps 120 px', sq.chip.endsWith('kidsin 40 min') && sq.time && sq.pill >= 120 && sq.arrow, JSON.stringify(sq));
  await patchState((body) => { longTitle(body); body.attention = ["Can't add or change events here", "The nightly backup didn't run"]; });
  await open('/?view=home&now=2026-10-21T11:35:00-05:00');
  sq = await ev(squeeze);
  ok('header chip: the "2 problems" count is never cut; the chip is', sq.cut === false && sq.time && sq.arrow, JSON.stringify(sq));
  await unpatch();
  await patchState((body) => { body.attention = ["Can't add or change events here", "The nightly backup didn't run"]; });
  await open('/?view=home');
  ok('problems: two notes make one "2 problems ›" pill in the home header, inside its slot', (await ev(`(() => { const p = document.querySelector('.hdr .warnp'); if (!p) return false; const r = p.getBoundingClientRect(); return p.textContent === '2 problems›' && r.right <= p.parentElement.getBoundingClientRect().right + 0.5 && r.height >= 55.5 && !document.querySelector('.hdr .stale'); })()`)));
  await ev(`document.querySelector('.hdr .warnp').click()`); await wait(`!!document.querySelector('.sheet .prob')`, 'problems sheet');
  ok('problems: the pill opens a sheet with each note and what to do', (await ev(`(() => { const r = [...document.querySelectorAll('.sheet .prob')]; return document.querySelector('.sheet h2').textContent === '2 things need fixing' && r.length === 2 && /calendar app on your phone/.test(r[0].textContent) && /get this looked at/.test(r[1].textContent); })()`)));
  await patchState((body) => { body.attention = ['Weather alerts not loading']; });
  await open('/?view=home');
  await ev(`document.querySelector('.hdr .warnp').click()`); await wait(`!!document.querySelector('.sheet .prob')`, 'problems sheet');
  ok('problems: the weather-alerts note says what to do', /Check a weather app\./.test(await ev(`document.querySelector('.sheet .prob').textContent`)));
  await patchState((body) => { body.attention = ['Saved dinners were lost']; });
  await open('/?view=home');
  await ev(`document.querySelector('.hdr .warnp').click()`); await wait(`!!document.querySelector('.sheet .prob')`, 'problems sheet');
  ok('problems: the lost-dinners note says a copy was kept', /A copy was kept/.test(await ev(`document.querySelector('.sheet .prob').textContent`)));
  await patchState((body) => { body.attention = ["Can't add or change events here", "The nightly backup didn't run"]; });
  await open('/?view=night&theme=dark');
  ok('problems: night shows every note under the date', (await ev(`[...document.querySelectorAll('.notes .stale')].map((x) => x.textContent).join('|')`)) === "Can't add or change events here|The nightly backup didn't run");
  await unpatch();
  // ---------- one calendar gave nothing: the server marks it partial and stale; the note is about the missing events
  await patchState((body) => { body.partial = { calendar: true }; body.stale = Object.assign({}, body.stale, { calendar: true }); });
  await open('/?view=home');
  ok('missing calendar: the pill says events are missing, not that the calendar is out of date', (await ev(`(() => { const t = document.querySelector('.hdr .warnp .t'); return !!t && t.textContent === 'Some events missing'; })()`)));
  await ev(`document.querySelector('.hdr .warnp').click()`); await wait(`!!document.querySelector('.sheet .prob')`, 'problems sheet');
  ok('missing calendar: the sheet warns a day may look free', (await ev(`/may look free/.test(document.querySelector('.sheet .prob').textContent)`)));
  await unpatch();
  // ---------- data too old: home and night fade and say since when
  await patchState((body) => { body.stale = Object.assign({}, body.stale, { calendar: true }); body.asOf = Object.assign({}, body.asOf, { calendar: new Date(Date.parse(body.now) - 7 * 36e5).toISOString() }); }); // 7 h before the server's own (pinned) clock
  await open('/?view=home');
  ok('too old: a calendar 7 h stale fades home and says since when, over the week', (await ev(`(() => { const m = document.querySelector('.screen.old > .oldmsg'); if (!m) return false; const r = m.getBoundingClientRect(); return /^Not updated since /.test(m.textContent) && getComputedStyle(document.querySelector('.week')).opacity === '0.3' && getComputedStyle(document.querySelector('.hdr')).opacity === '1' && r.left > 0 && r.right < 1280; })()`)));
  await open('/?view=night&theme=dark');
  ok('too old: night says it too', (await ev(`!!document.querySelector('.screen.old > .oldmsg')`)));
  await unpatch();
  await patchState((body) => { body.stale = Object.assign({}, body.stale, { weather: true }); body.asOf = Object.assign({}, body.asOf, { weather: new Date(Date.parse(body.now) - 9 * 36e5).toISOString() }); });
  await open('/?view=home');
  ok('weather only, 9 h old: the pill names it, only the temperatures fade, events and lists stay', (await ev(`(() => { const t = document.querySelector('.hdr .warnp .t'); return !!t && /^Weather out of date · updated /.test(t.textContent) && !document.querySelector('.oldmsg') && !!document.querySelector('.screen.wold')
    && getComputedStyle(document.querySelector('.icp')).opacity === '0.35' && getComputedStyle(document.querySelector('.week')).opacity === '1'; })()`)));
  await open('/?view=forecast');
  ok('forecast: weather 9 h old says so in the header and fades the pictures, as home does', (await ev(`(() => { const t = document.querySelector('.hdr .warnp .t'); return !!document.querySelector('.screen.wold') && !!t && /^Weather out of date/.test(t.textContent) && getComputedStyle(document.querySelector('.icp')).opacity === '0.35'; })()`)));
  ok('forecast: weather merely old does not say it isn\'t loading', (await ev(`!document.body.textContent.includes("isn't loading")`)));
  await unpatch();
  await patchState((body) => { body.down = { calendar: true }; body.stale = Object.assign({}, body.stale, { calendar: true, weather: true }); body.asOf = Object.assign({}, body.asOf, { weather: new Date(Date.parse(body.now) - 9 * 36e5).toISOString() }); });
  await open('/?view=forecast');
  ok('forecast: calendar down + weather old shows "2 problems" and the clock stays in the header', (await ev(`(() => { const hd = document.querySelector('.hdr'), t = hd.querySelector('.warnp .t'), c = hd.querySelector('.clock').getBoundingClientRect(), r = hd.getBoundingClientRect(); return !!t && t.textContent === '2 problems' && hd.scrollWidth <= hd.clientWidth && c.right <= r.right && c.top >= r.top && c.bottom <= r.bottom; })()`)));
  await unpatch();
  await patchState((body) => { body.down = { calendar: true }; body.stale = Object.assign({}, body.stale, { calendar: true, lists: true }); body.asOf = Object.assign({}, body.asOf, { lists: new Date(Date.parse(body.now) - 30 * 36e5).toISOString() }); });
  const listFits = `(() => { const hd = document.querySelector('.hdr'), t = hd.querySelector('.warnp .t'), c = hd.querySelector('.clock').getBoundingClientRect(), r = hd.getBoundingClientRect(), n = hd.querySelector('h1 + .mu');
    return !!t && t.textContent === '2 problems' && !hd.querySelector('.stale') && hd.scrollWidth <= hd.clientWidth && c.right <= r.right && c.top >= r.top && c.bottom <= r.bottom && n.getBoundingClientRect().height < 36; })()`; // count on one line (one 20px line is ~24 px, two ~48)
  for (const q of ['groceries', 'groceries&layout=columns', 'todos']) {
    await open('/?view=list&list=' + q);
    ok('list ' + q + ': calendar down + lists old shows "2 problems", the count on one line and the clock in the header', (await ev(listFits)));
  }
  await unpatch();
  // calendar not loading: no view may read as a free week
  await patchState((body) => { body.down = { calendar: true }; body.stale = Object.assign({}, body.stale, { calendar: true }); body.calendar = Object.assign({}, body.calendar, { events: [] }); });
  const calNote = `[...document.querySelectorAll('.hdr .stale')].some((s) => s.textContent === 'Calendar not loading')`;
  await open('/?view=month');
  ok('calendar not loading: the month header says so', (await ev(calNote)));
  await ev(`[...document.querySelectorAll('.hdr .pill')].find((b) => b.textContent === 'Today').click()`); await wait(`!!document.querySelector('.tl')`, 'day view');
  ok('calendar not loading: the day header says so', (await ev(calNote)));
  await open('/?view=night&theme=dark');
  ok('calendar not loading: the night card says so, not "Nothing planned"', (await ev(`(() => { const t = document.body.textContent; return /Calendar not loading/.test(document.querySelector('.card.none').textContent) && !/Nothing planned/.test(t); })()`)));
  await unpatch();
  // the Month and Day views' own read: a calendar with nothing to give for that range says so
  await patchState((body) => { body.partial = true; }, '*api/calendar*');
  const someMissing = `[...document.querySelectorAll('.hdr .stale')].some((s) => s.textContent === 'Some events missing') && document.querySelector('.hdr .clock').getBoundingClientRect().right <= document.querySelector('.hdr').getBoundingClientRect().right + 1`;
  await open('/?view=month');
  ok('a calendar missing from the range: the month header says so', await until(() => ev(someMissing), 5000, 'note').catch(() => false));
  await ev(`[...document.querySelectorAll('.hdr .pill')].find((b) => b.textContent === 'Today').click()`); await wait(`!!document.querySelector('.tl')`, 'day view');
  ok('a calendar missing from the range: the day header says so', await until(() => ev(someMissing), 5000, 'note').catch(() => false));
  await unpatch();
  for (const [flag, words] of [['stale', 'Calendar out of date'], ['down', 'Calendar not loading']]) {
    await patchState(flag === 'stale' ? (body) => { body.stale = true; } : (body) => { body.down = true; }, '*api/calendar*');
    await open('/?view=month');
    ok(`the month's own read is ${flag}: the header says so`, await until(() => ev(`[...document.querySelectorAll('.hdr .stale')].some((s) => s.textContent === ${JSON.stringify(words)})`), 5000, 'note').catch(() => false));
    await unpatch();
  }
  await patchState((body) => { const t = new Date(Date.parse(body.now) - 30 * 36e5).toISOString(); body.stale = Object.assign({}, body.stale, { calendar: true, lists: true }); body.asOf = Object.assign({}, body.asOf, { calendar: t, lists: t }); });
  await open('/?view=home&season=christmas');
  ok('a long note stays inside its header slot, two lines at most, and keeps its "›"', (await ev(`(() => { const p = document.querySelector('.hdr .warnp'), t = p && p.querySelector('.t'); if (!t) return false;
    const r = p.getBoundingClientRect(), c = p.querySelector('.wi').lastChild.getBoundingClientRect(); return t.getBoundingClientRect().height <= 45 && r.right <= p.parentElement.getBoundingClientRect().right + 0.5 && p.querySelector('.wi').lastChild.textContent === '›' && c.right <= r.right; })()`)));
  for (const q of ['groceries', 'groceries&layout=columns', 'todos']) {
    await open('/?view=list&list=' + q);
    ok('list ' + q + ': one long note fits in the pill ("…" if too long) with its "›", the count on one line and the clock in the header', (await ev(`(() => { const hd = document.querySelector('.hdr'), p = hd.querySelector('.warnp'), t = p && p.querySelector('.t'); if (!t) return false;
      const r = p.getBoundingClientRect(), c = hd.querySelector('.clock').getBoundingClientRect(), h = hd.getBoundingClientRect(), n = hd.querySelector('h1 + .mu');
      return /^Calendar and lists out of date/.test(t.textContent) && p.querySelector('.wi').lastChild.textContent === '›' && p.querySelector('.wi').lastChild.getBoundingClientRect().right <= r.right && n.getBoundingClientRect().height < 36 && r.right <= p.parentElement.getBoundingClientRect().right + 0.5 && hd.scrollWidth <= hd.clientWidth && c.right <= h.right; })()`)));
  }
  await unpatch();
  await open('/?view=home');
  ok('too old: fresh data, no fade', (await ev(`!!document.querySelector('.week') && !document.querySelector('.screen.old')`)));

  // ---------- night: the holiday picture sits right of the clock, clear of its widest time
  await open('/?theme=dark&view=night&season=christmas&now=2026-10-21T12:59');
  await wait(`!!document.querySelector('.js-t') && document.querySelector('.js-t').textContent.length > 0`, 'night clock');
  ok('night: a holiday shows its picture, clear of the clock at 12:59', (await ev(`(() => { const p = document.querySelector('.ico.season.night svg'); if (!p) return false; const r = p.getBoundingClientRect(), ap = document.querySelector('.js-ap').getBoundingClientRect(); return r.width > 140 && ap.right < r.left; })()`)));
  await open('/?theme=dark&view=night&now=2026-10-21T12:00'); // a date with no holiday, whatever the real date is
  ok('night: no holiday, no picture', (await ev(`!!document.querySelector('.bigclock') && !document.querySelector('.ico.season')`)));
  await open('/?theme=dark&view=night&now=2026-10-19T21:30'); // nothing left today, nothing tomorrow
  const coming = await ev(`(() => { const c = document.querySelector('.night .card.grow'); return { lab: c.querySelector('.lab').textContent, days: [...c.querySelectorAll('.nday')].map((x) => x.textContent), rows: [...c.querySelectorAll('.nrow:not(.btn) .n')].map((x) => x.textContent), more: (c.querySelector('.btn.nrow') || {}).textContent, fits: c.getBoundingClientRect().bottom <= document.querySelector('.bottom').getBoundingClientRect().top }; })()`);
  ok('night: with tomorrow empty, "Coming up" folds it into its date line, shows the next days and counts what does not fit', coming.lab === 'Coming up' && coming.days.join() === 'Tomorrow, Tue Oct 20 · nothing planned,Wed Oct 21' && coming.rows.join() === 'Dentist,Soccer practice' && coming.more === '+4 more ›', JSON.stringify(coming));
  ok('night: "Coming up" ends above the bottom bar', coming.fits);
  await open('/?theme=dark&view=night&now=2027-03-09T21:30'); // far from the sample week: nothing in the next three days
  ok('night: three empty days make one "Nothing planned" line in a card that shrinks to fit', (await ev(`(() => { const c = [...document.querySelectorAll('.night .card')].find((x) => /Coming up/.test(x.textContent)); return !!c && !c.classList.contains('grow') && /Nothing planned/.test(c.textContent) && /through Friday, March 12/.test(c.textContent) && !c.querySelector('.nday'); })()`)));

  await patchState((body) => { const t = new Date(Date.parse(body.now) - 30 * 36e5).toISOString(); body.stale = Object.assign({}, body.stale, { calendar: true, lists: true }); body.asOf = Object.assign({}, body.asOf, { calendar: t, lists: t }); });
  await open('/?view=forecast');
  ok('forecast: one long note takes two lines at most, left of the clock, and the clock stays in the header', (await ev(`(() => { const hd = document.querySelector('.hdr'), t = hd.querySelector('.warnp .t'), p = hd.querySelector('.warnp').getBoundingClientRect(), c = hd.querySelector('.clock').getBoundingClientRect(), r = hd.getBoundingClientRect(); return !!t && /^Calendar and lists out of date/.test(t.textContent) && t.getBoundingClientRect().height <= 45 && p.right <= c.left && hd.scrollWidth <= hd.clientWidth && c.right <= r.right; })()`)));
  await unpatch();
  await open('/?view=forecast&season=christmas');
  ok('forecast: the place name comes from PLACE in .env', (await ev(`[...document.querySelectorAll('.hdr .mu')].some((e) => e.textContent === 'Springfield, ST')`)));
  ok('forecast: in a holiday theme the weather icons keep plain colors and the bars take the accent', (await ev(`(() => { const st = getComputedStyle(document.getElementById('stage')), ac = document.createElement('i'); ac.style.color = st.getPropertyValue('--ac'); document.body.appendChild(ac); const a = getComputedStyle(ac).color; ac.remove(); const ic = getComputedStyle(document.querySelector('.frow .icp')).color, hr = getComputedStyle(document.querySelector('.hrow > span')).color, fill = getComputedStyle(document.querySelector('.fill')).backgroundColor; return ic === st.color && hr === st.color && fill === a && ic !== a; })()`)));
  ok('forecast: with weather, the weather source is credited', (await ev(`!!document.querySelector('.credit')`)));

  // ---------- data the page doesn't expect: the state without any weather section must not blank a screen
  await patchState((body) => { delete body.weather; });
  await open('/?view=forecast');
  ok('forecast: without weather data it shows a page, not a blank screen', (await ev(`!!document.querySelector('h1') && document.querySelector('h1').textContent === 'Forecast' && document.body.textContent.includes("The weather isn't loading right now") && document.body.textContent.includes('No hourly weather right now')`)));
  ok('forecast: without weather data it says what to do if it lasts, and credits no weather source', (await ev(`document.body.textContent.includes("If it's still like this tomorrow, get it looked at.") && !document.querySelector('.credit')`)));
  await open('/?theme=dark&view=night');
  ok('night: without weather data it shows dashes, not a blank screen', (await ev(`!!document.querySelector('.bigclock') && document.body.textContent.includes('–')`)));
  await open('/?view=home');
  ok('home: without weather data the week still shows', (await ev(`document.querySelectorAll('.day').length === 7`)));
  await unpatch();
  await patchState((body) => { body.weather.daily = body.weather.daily.slice(2); }); // today and tomorrow lose their weather, the rest keep it
  await open('/?view=home');
  const mixed = await ev(`[...document.querySelectorAll('.day .hd')].map((h) => Math.round(h.getBoundingClientRect().bottom) + (h.querySelector('.icp .ico') ? '' : '-'))`);
  ok('home: a day without weather ends its header at the same line as a day with it', mixed.filter((x) => x.endsWith('-')).length === 2 && new Set(mixed.slice(1).map((x) => x.replace('-', ''))).size === 1 && parseInt(mixed[1], 10) - parseInt(mixed[0], 10) === 16, JSON.stringify(mixed));
  await unpatch();

  // ---------- calendar edits (sample week; the server's sample store changes at once): add, edit, delete with Undo
  const onDay = async (d) => (await (await fetch(`${base}/api/calendar?from=${d}&to=${d}`)).json()).events;
  const find22 = async (t) => (await onDay('2026-10-22')).find((e) => e.title === t);
  const openThu = async () => { await open('/?view=month'); await ev(`[...document.querySelectorAll('.cell')].find((c) => c.getAttribute('aria-label').startsWith('Thursday, October 22')).click()`); await wait(`(document.querySelector('h1') || {}).textContent === 'Thursday, October 22' && document.querySelectorAll('.tev').length > 0`, 'day view'); };
  // The Day view's own read is held until the add sheet is open, then let through: Save must still draw into the list the Day view
  // shows by then. On a slow runner that read often answered after the tap (CI: "Yoga first drawn NOT pulsing, 2422 ms").
  let heldDay = null;
  await send('Fetch.enable', { patterns: [{ urlPattern: '*api/calendar?from=2026-10-22&to=2026-10-22*', requestStage: 'Request' }] });
  onEvent = (d) => { if (d.method === 'Fetch.requestPaused') { if (heldDay) send('Fetch.continueRequest', { requestId: d.params.requestId }); else heldDay = d.params.requestId; } };
  await openThu();
  await clickText('Add event', '.act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'New event'`, 'add sheet');
  await until(() => heldDay, 5000, "the Day view's own read held"); await send('Fetch.continueRequest', { requestId: heldDay }); await unpatch();
  ok('calendar: the add sheet starts on Family at 9:00 AM to 10:00 AM', (await ev(`document.querySelector('.sheet .chip2.sel').textContent + '|' + [...document.querySelectorAll('.sheet span')].map((s) => s.textContent).filter((t) => /M$/.test(t)).join()`)) === 'Family|9:00 AM,10:00 AM');
  ok('calendar: the chosen person is announced as pressed, the others as not', await ev(`[...document.querySelectorAll('.sheet .chip2')].every((c) => c.getAttribute('aria-pressed') === String(c.classList.contains('sel'))) && document.querySelector('.sheet .chip2[aria-pressed="true"]').textContent === 'Family'`));
  await clickText('Save', '.sheet .act'); await sleep(200);
  ok('calendar: Save without a name stays on the sheet', (await ev(`document.querySelector('.sheet h2').textContent`)) === 'New event');
  await clickText('Type a name…', '.sheet .input'); await wait(`!!document.querySelector('.kbd')`, 'keyboard');
  for (const k of ['Y', 'o', 'g', 'a']) await clickText(k, '.key');
  await clickText('Done', '.key'); await wait(`(document.querySelector('.sheet .input') || {}).textContent === 'Yoga'`, 'add sheet again');
  await clickText('John', '.sheet .chip2');
  await wait(`[...document.querySelectorAll('.sheet .chip2[aria-pressed="true"]')].map((c) => c.textContent).join() === 'John'`, 'John announced as pressed, Family no longer');
  await ev(`document.querySelector('[aria-label="Start later"]').click()`); await ev(`document.querySelector('[aria-label="End later"]').click()`);
  // __first: how Yoga was first drawn, printed if the pulse is missed (CI flake until the sheet read the lists on screen at Save, see the held read above)
  await ev(`window.__pulsed = false; window.__first = ''; window.__t0 = Date.now(); new MutationObserver(() => { if (document.querySelector('.tev.pulse')) window.__pulsed = true; const y = !window.__first && [...document.querySelectorAll('.tev')].find((b) => b.textContent.startsWith('Yoga')); if (y) window.__first = 'Yoga first drawn ' + (y.classList.contains('pulse') ? '' : 'NOT ') + 'pulsing, ' + (Date.now() - window.__t0) + ' ms after Save was armed'; }).observe(document.body, { subtree: true, childList: true, attributes: true })`);
  await clickText('Save', '.sheet .act'); await wait(`!document.querySelector('.sheet') && !![...document.querySelectorAll('.tev')].find((b) => b.textContent.startsWith('Yoga'))`, 'back on the Day view');
  ok('calendar: the new event is on the Day view at once and pulses', (await ev(`window.__pulsed`)), await ev(`window.__pulsed ? '' : window.__first`));
  await clickText('Back', '.hdr .btn'); await wait(`(document.querySelector('h1') || {}).textContent === 'October 2026'`, 'month');
  ok('calendar: the month it came from shows the new event at once', (await ev(`document.querySelector('.cell[aria-label^="Thursday, October 22"]').getAttribute('aria-label').endsWith('5 events')`)), await ev(`document.querySelector('.cell[aria-label^="Thursday, October 22"]').getAttribute('aria-label')`));
  const yoga = await until(() => find22('Yoga'), 10000, 'Yoga on the server');
  ok('calendar: Save adds the event on John\'s calendar, 9:15 to 10:30 CDT', yoga.calendarName === 'John' && !yoga.allDay && Date.parse(yoga.start) === Date.parse('2026-10-22T09:15:00-05:00') && Date.parse(yoga.end) === Date.parse('2026-10-22T10:30:00-05:00'), JSON.stringify(yoga));
  await openThu();
  ok('calendar: a Day view opened again shows the new event from the server', (await ev(`!![...document.querySelectorAll('.tev')].find((b) => b.textContent.startsWith('Yoga'))`)));
  await clickText('Back', '.hdr .btn'); await wait(`(document.querySelector('h1') || {}).textContent === 'October 2026'`, 'month');
  await ev(`[...document.querySelectorAll('.cell')].find((c) => c.getAttribute('aria-label').startsWith('Saturday, October 24')).click()`); await wait(`!!document.querySelector('.tev[aria-label*=" game, "]')`, 'game day view');
  await ev(`document.querySelector('.tev[aria-label*=" game, "]').click()`); await sleep(300);
  ok('calendar: a game has no Edit or Delete', (await ev(`[...document.querySelectorAll('.sheet .act')].map((b) => b.textContent).join()`)) === 'Close');
  await openThu();
  await ev(`[...document.querySelectorAll('.tev')].find((b) => b.textContent.startsWith('Lunch with Mom')).click()`); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Lunch with Mom'`, 'event sheet');
  await clickText('Edit', '.sheet .act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Edit event'`, 'edit sheet');
  ok('calendar: the edit sheet starts from the event (Mary, 12:30 PM)', (await ev(`document.querySelector('.sheet .chip2.sel').textContent + '|' + document.querySelector('.sheet .input').textContent`)) === 'Mary|Lunch with Mom' && (await ev(`document.querySelector('.sheet').textContent.includes('12:30 PM')`)));
  await clickText('Cancel', '.sheet .act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Lunch with Mom'`, 'details again');
  ok('calendar: Cancel in the edit sheet goes back to the event details', true);
  await clickText('Edit', '.sheet .act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Edit event'`, 'edit sheet');
  await ev(`document.querySelector('[aria-label="Start later"]').click()`); await ev(`document.querySelector('[aria-label="Start later"]').click()`);
  await clickText('Family', '.sheet .chip2');
  await ev(`(() => { const s = XMLHttpRequest.prototype.send; XMLHttpRequest.prototype.send = function (b) { if (b) window.__sent = b; s.call(this, b); }; })()`);
  await clickText('Save', '.sheet .act'); await wait(`!document.querySelector('.sheet') && (document.querySelector('h1') || {}).textContent === 'Thursday, October 22'`, 'day view after edit');
  ok('calendar: an edit that leaves the name alone does not send it ("(No title)" must not become a real name)', !('title' in JSON.parse(await ev(`window.__sent`))) && !!(await until(() => find22('Lunch with Mom'), 5000, 'lunch keeps its name')), await ev(`window.__sent`));
  ok('calendar: Save from an edit opened on the Day view returns to the Day view', true);
  const lunch = await until(async () => { const e = await find22('Lunch with Mom'); return e && e.calendarName === 'Family' && e; }, 10000, 'edited lunch');
  ok('calendar: the edit moves it to Family at 1:00 to 2:00 PM (the length stays)', Date.parse(lunch.start) === Date.parse('2026-10-22T13:00:00-05:00') && Date.parse(lunch.end) === Date.parse('2026-10-22T14:00:00-05:00'), JSON.stringify(lunch));
  await openThu();
  await ev(`[...document.querySelectorAll('.tev')].find((b) => b.textContent.startsWith('Piano lesson')).click()`); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Piano lesson'`, 'piano sheet');
  await clickText('Delete', '.sheet .act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Delete Piano lesson?'`, 'confirm');
  await clickText('Delete', '.sheet .act'); await wait(`!document.querySelector('.sheet')`, 'day view after delete');
  // polled, not read once: on CI the redraw or toast can land a frame after the sheet closes (failed twice on main)
  const deleted = await until(() => ev(`![...document.querySelectorAll('.tev')].find((b) => b.textContent.startsWith('Piano')) && !!document.querySelector('.toast.undo')`), 1000, 'delete').catch((e) => { if (died) throw e; return false; }); // a dead server or Chrome still aborts the run
  ok('calendar: a confirmed delete leaves the Day view at once, with an Undo toast', deleted, deleted ? '' : await ev(`'piano row: ' + !![...document.querySelectorAll('.tev')].find((b) => b.textContent.startsWith('Piano')) + ', toast: ' + !!document.querySelector('.toast.undo')`));
  await clickText('Back', '.hdr .btn'); await wait(`(document.querySelector('h1') || {}).textContent === 'October 2026'`, 'month');
  ok('calendar: the month it came from drops it at once too', (await ev(`document.querySelector('.cell[aria-label^="Thursday, October 22"]').getAttribute('aria-label').endsWith('4 events')`)));
  await clickText('Undo', '.toast.undo .btn'); await sleep(300);
  ok('calendar: Undo brings it back and nothing is sent', (await ev(`document.querySelector('.cell[aria-label^="Thursday, October 22"]').getAttribute('aria-label').endsWith('5 events')`)) && !!(await find22('Piano lesson')));
  await ev(`document.querySelector('.cell[aria-label^="Thursday, October 22"]').click()`); await wait(`(document.querySelector('h1') || {}).textContent === 'Thursday, October 22' && document.querySelectorAll('.tev').length > 0`, 'day view');
  await ev(`[...document.querySelectorAll('.tev')].find((b) => b.textContent.startsWith('Yoga')).click()`); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Yoga'`, 'yoga sheet');
  await clickText('Delete', '.sheet .act'); await wait(`!!document.querySelector('.sheet h2') && document.querySelector('.sheet h2').textContent === 'Delete Yoga?'`, 'confirm');
  await clickText('Delete', '.sheet .act');
  await until(async () => !(await find22('Yoga')), 12000, 'Yoga deleted after the Undo time');
  ok('calendar: without Undo the delete reaches the server', true);

  // ---------- an event on several calendars: every one is named before an edit or a delete reaches it (Dentist: John + Family)
  {
    const sheetText = () => ev(`document.querySelector('.sheet').textContent`);
    const openDentist = async () => { await open('/?view=home'); await ev(`[...document.querySelectorAll('.evb')].find((b) => b.textContent.includes('Dentist')).click()`); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Dentist'`, 'dentist sheet'); };
    const askDelete = async () => { await clickText('Delete', '.sheet .act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Delete Dentist?'`, 'delete question'); };
    await openDentist(); await askDelete();
    ok('shared event: the delete question names every calendar', (await sheetText()).includes("Family's and John's calendars"), await sheetText());
    await clickText('Cancel', '.sheet .act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Dentist'`, 'dentist sheet again');
    await clickText('Edit', '.sheet .act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Edit event'`, 'dentist form');
    ok('shared event: the edit sheet names every calendar, and fits', (await sheetText()).includes("Save changes it on Family's and John's calendars.") && (await ev(`(() => { const b = document.querySelector('.sheet .sbody'); return b.scrollHeight <= b.clientHeight + 1; })()`)), await sheetText());
    await clickText('Mary', '.sheet .chip2'); await wait(`document.querySelector('.sheet').textContent.includes("Mary's calendar and")`, 'moved note').catch(() => 0);
    ok('shared event: picking another person says which copies go', (await sheetText()).includes("Save puts it on Mary's calendar and takes it off Family's and John's."), await sheetText());
    await clickText('Family', '.sheet .chip2'); await wait(`document.querySelector('.sheet').textContent.includes("Family's calendar and")`, 'kept copy note').catch(() => 0);
    ok('shared event: picking a person who already has a copy says only the others go', (await sheetText()).includes("Save puts it on Family's calendar and takes it off John's."), await sheetText());
    await clickText('Cancel', '.sheet .act');
    await patchState((b) => { b.calendar.events.filter((e) => e.title === 'Dentist').forEach((e) => { e.rid = e.start; }); });
    await openDentist(); await askDelete();
    ok('shared event: the question for a repeating one names every calendar', (await sheetText()).includes("It repeats on Family's and John's calendars. Delete just this one, or every one?"), await sheetText());
    await clickText('Cancel', '.sheet .act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Dentist'`, 'dentist sheet after the question');
    await clickText('Edit', '.sheet .act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Edit event'`, 'repeating form');
    await clickText('Save', '.sheet .act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Change Dentist'`, 'change question');
    ok('shared event: the question for changing a repeating one names every calendar', (await sheetText()).includes("It repeats on Family's and John's calendars. Change just this one, or every one?"), await sheetText());
    await unpatch();
    await patchState((b) => { b.calendar.events.filter((e) => e.title === 'Dentist').forEach((e) => { e.calendars.push('School'); }); }); // a view-only feed: the server leaves its copy alone
    await openDentist(); await askDelete();
    ok('shared event: a copy on a view-only calendar is not promised', (await sheetText()).includes("Family's and John's calendars") && !(await sheetText()).includes('School'), await sheetText());
    await unpatch();
  }

  // ---------- the month shows an edited time at once, not when the save lands (the save is held back 8 s here)
  {
    const cell = () => ev(`document.querySelector('.cell[aria-label^="Thursday, October 29"]').textContent`);
    for (const [title, h] of [['Haircut', 14], ['Vet', 18]]) await fetch(base + '/api/events', { method: 'POST', headers: { 'content-type': 'application/json', 'x-dashboard': '1' }, body: JSON.stringify({ calendar: 'John', title, allDay: false, start: `2026-10-29T${h}:00:00Z`, end: `2026-10-29T${h + 1}:00:00Z` }) });
    await open('/?view=month'); await wait(`document.querySelector('.cell[aria-label^="Thursday, October 29"]').textContent.includes('9:00 Haircut')`, 'Haircut on the month');
    await ev(`(() => { const s = XMLHttpRequest.prototype.send; XMLHttpRequest.prototype.send = function (b) { if (b) setTimeout(() => s.call(this, b), 8000); else s.call(this, b); }; })()`);
    await ev(`document.querySelector('.cell[aria-label^="Thursday, October 29"]').click()`); await wait(`[...document.querySelectorAll('.tev')].some((b) => b.textContent.startsWith('Haircut'))`, 'Haircut on the day');
    await ev(`[...document.querySelectorAll('.tev')].find((b) => b.textContent.startsWith('Haircut')).click()`); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Haircut'`, 'haircut sheet');
    await clickText('Edit', '.sheet .act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Edit event'`, 'haircut form');
    await ev(`document.querySelector('[aria-label="Start later"]').click()`); await clickText('Save', '.sheet .act'); await wait(`!document.querySelector('.sheet')`, 'day view after the edit');
    await ev(`[...document.querySelectorAll('.tev')].find((b) => b.textContent.startsWith('Vet')).click()`); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Vet'`, 'vet sheet'); // a delete taken back puts Vet last in the list again, as before the edit
    await clickText('Delete', '.sheet .act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Delete Vet?'`, 'confirm'); await clickText('Delete', '.sheet .act'); await wait(`!!document.querySelector('.toast.undo')`, 'undo toast'); await clickText('Undo', '.toast.undo .btn');
    await clickText('Back', '.hdr .btn'); await wait(`(document.querySelector('h1') || {}).textContent === 'October 2026'`, 'month');
    ok('month: an edited time shows at once, before the save lands', (await cell()).includes('9:15 Haircut') && (await onDay('2026-10-29')).some((e) => e.title === 'Haircut' && Date.parse(e.start) === Date.parse('2026-10-29T14:00:00Z')), await cell());
    await until(async () => (await onDay('2026-10-29')).some((e) => Date.parse(e.start) === Date.parse('2026-10-29T14:15:00Z')), 15000, 'haircut saved');
  }

  // ---------- failure handling
  await open('/?view=list&list=groceries');
  await patchState((body) => { delete body.lists.todos; }); // home needs it, so home throws on its next draw
  const rEggs = await ev(`[...document.querySelectorAll('.lrow .main')].find((b) => b.textContent.includes('Eggs')).click(), +document.getElementById('stage').dataset.read`); // a write: the page re-reads the state soon after
  await until(async () => (await byName('Eggs')).checked, 5000, 'Eggs checked on the server'); await drawnAfter(rEggs); // then the re-read lands and a draw is tried once no finger is down
  await clickText('Back', '.hdr .btn'); await until(() => ev(`!!document.querySelector('.broken')`), 5000, 'not-updating chip').catch(() => 0);
  ok('a view that fails to redraw keeps the old screen and says it is not updating', (await ev(`!!document.querySelector('.broken') && document.querySelector('.broken').textContent === 'Screen not updating' && document.querySelectorAll('#stage .lrow').length > 0`)), await ev(`document.querySelector('h1') && document.querySelector('h1').textContent`));
  await unpatch();
  await open('/?view=list&list=groceries'); await ev(`document.querySelector('.showdone').click()`); await wait(`!!document.querySelector('.name.done')`, 'checked rows'); await ev(`[...document.querySelectorAll('.lrow .main')].find((b) => b.textContent.includes('Eggs')).click()`); // put Eggs back (it is behind "Show N checked today")
  await until(async () => !(await byName('Eggs')).checked, 5000, 'Eggs unchecked again');
  await ev(`setTimeout(() => { throw new Error('e2e uncaught ' + 'boom'); }), 1`);
  const logged = await until(() => serverLog.split('\n').find((l) => l.includes('e2e uncaught boom')), 5000, 'the page error in the server log').catch(() => '');
  ok('an uncaught page error reaches the server log, with its view', /^page: \[list [^\]]*\] e2e uncaught boom$/.test(logged), logged);
  // ---------- free text: very long titles in every place that shows them
  const LONG = 'Parent teacher conference and curriculum night with the whole third grade team in the east wing library';
  const WORD = 'Supercalifragilisticexpialidocious'.repeat(3); // no space to break at
  let longState = (body) => {
    const ev = (id, title, from, to) => ({ id, uid: id, title, start: '2026-10-22T' + from + ':00-05:00', end: '2026-10-22T' + to + ':00-05:00', allDay: false, location: '', calendarName: 'Family' });
    if (!body.calendar) { if (Array.isArray(body.events)) body.events = longEvents(ev); return; } // /api/events
    body.calendar.events = longEvents(ev);
    longLists(body);
  };
  const longEvents = (ev) => [ev('l1', LONG, '08:00', '09:00'), ev('l2', LONG + ' ' + LONG, '10:00', '15:00'), ev('l3', WORD, '16:00', '17:00'),
      ev('o1', LONG, '18:00', '19:00'), ev('o2', LONG, '18:00', '19:00'), ev('o3', LONG, '18:00', '19:00'), ev('s1', 'Vet', '20:00', '22:00'),
      { ...ev('a1', LONG, '00:00', '00:00'), allDay: true, start: '2026-10-22', end: '2026-10-23' }];
  const longLists = (body) => {
    for (const k in body.dinner.week) body.dinner.week[k] = LONG; body.dinner.week['2026-10-22'] = LONG; body.dinner.tonight = LONG;
    for (const list of Object.values(body.lists)) list.items.forEach((item) => { item.content = LONG; });
  };
  const inPage = `document.getElementById('stage').getBoundingClientRect()`;
  const spill = () => ev(`(() => { const p = ${inPage}; return [...document.querySelectorAll('#stage > div *')].filter((e) => { const r = e.getBoundingClientRect(); if (!r.width || e.closest('.adstrip')) return false; return r.right > p.right + 1 || r.left < p.left - 1 || (!e.closest('.js-scroll') && (r.bottom > p.bottom + 1 || r.top < p.top - 1)); }).map((e) => e.tagName + '.' + e.className).slice(0, 4).join(); })()`);
  const shoot = async (n) => { if (process.env.SHOTS) (await import('node:fs')).writeFileSync(process.env.SHOTS + '/' + n + '.png', Buffer.from((await send('Page.captureScreenshot')).result.data, 'base64')); };
  for (const [name, path] of [['home', '/?view=home'], ['month', '/?view=month'], ['night', '/?view=night'], ['groceries', '/?view=list&list=groceries'], ['todos', '/?view=list&list=todos']]) {
    await patchState(longState, '*api/*');
    await open(path); await shoot(name);
    const out = await spill();
    ok('long text: nothing spills off the ' + name + ' screen', out === '', out);
  }
  await patchState(longState, '*api/*');
  await open('/?view=month'); await ev(`document.querySelector('.cell[aria-label^="Thursday, October 22"]').click()`); await wait(`document.querySelectorAll('.tev').length === 7`, 'long-title day');
  await sleep(800); await shoot('day');
  const boxes = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('.tev')].map((b) => { const r = b.getBoundingClientRect(), t = b.querySelector('b'), m = b.querySelector('.mu'), mr = m.getBoundingClientRect();
    return { one: b.classList.contains('one'), h: r.height, timeIn: mr.bottom <= r.bottom + 0.5 && mr.right <= r.right + 0.5, titleIn: t.getBoundingClientRect().bottom <= r.bottom + 0.5, whole: t.scrollHeight <= t.clientHeight + 1 && t.scrollWidth <= t.clientWidth + 1, lines: Math.round(t.getBoundingClientRect().height / parseFloat(getComputedStyle(t).lineHeight)), end: getComputedStyle(m.querySelector('.end')).display !== 'none' }; }))`));
  ok('long text: on the Day view every title and time stays inside its box', boxes.every((b) => b.timeIn && b.titleIn), JSON.stringify(boxes));
  ok('long text: a tall box shows the whole title on several lines; a short box keeps one line and its time', boxes[1].whole && boxes[1].lines >= 2 && !boxes[1].one && boxes[0].one && boxes[0].lines === 1 && boxes[0].end, JSON.stringify(boxes.slice(0, 2)));
  ok('long text: a narrow box drops the end time, not the start', boxes.slice(3, 6).every((b) => !b.end), JSON.stringify(boxes.slice(3, 6)));
  ok('long text: a cut one-row title ends in an ellipsis', await ev(`getComputedStyle(document.querySelector('.tev.one b')).textOverflow === 'ellipsis'`));
  // short titles side by side keep their whole time; eight at once give the title the room
  const side = async (titles) => {
    await patchState((body) => { const list = body.calendar ? body.calendar.events : body.events; if (!list) return; list.splice(0, list.length, ...titles.map((title, i) => ({ id: 'n' + i, uid: 'n' + i, title, start: '2026-10-22T18:00:00-05:00', end: '2026-10-22T19:00:00-05:00', allDay: false, location: '', calendarName: 'Family' }))); }, '*api/*');
    await open('/?view=month'); await ev(`document.querySelector('.cell[aria-label^="Thursday, October 22"]').click()`); await wait(`document.querySelectorAll('.tev').length === ${titles.length}`, 'side by side day'); await sleep(800);
    return JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('.tev')].map((b) => { const t = b.querySelector('b'), m = b.querySelector('.mu'); return { title: t.getBoundingClientRect().width, whole: t.scrollWidth <= t.clientWidth, time: getComputedStyle(m).display !== 'none', end: getComputedStyle(m.querySelector('.end')).display !== 'none' }; }))`));
  };
  const three = await side(['Vet', 'Gym', 'Art']);
  ok('long text: short titles in three columns keep the start and end time', three.every((b) => b.whole && b.time && b.end), JSON.stringify(three));
  const eight = await side(Array(8).fill(LONG));
  ok('long text: in very narrow boxes the title keeps the room and the time goes', eight.every((b) => b.title > 40 && !b.time), JSON.stringify(eight));
  await patchState(longState, '*api/*');
  await open('/?view=month'); await ev(`document.querySelector('.cell[aria-label^="Thursday, October 22"]').click()`); await wait(`document.querySelectorAll('.tev').length === 7`, 'long-title day again'); await sleep(800);
  await ev(`document.querySelector('.tev').click()`); await wait(`!!document.querySelector('.sheet h2')`, 'long sheet'); await sleep(800); await shoot('sheet');
  ok('long text: nothing spills off the event sheet', (await spill()) === '', await spill());
  // with room to spare, the week card and the all-day strip show more; a huge title never pushes a sheet's buttons away
  const ROOMY = 'Parent teacher conference and curriculum night in the library';
  const HUGE = (LONG + ' ').repeat(7);
  const only = async (title, extra) => { await patchState((body) => {
    const list = body.calendar ? body.calendar.events : body.events;
    if (list) list.splice(0, list.length, { id: 'r1', uid: 'r1', title, start: '2026-10-22', end: '2026-10-23', allDay: true, location: '', calendarName: 'Family' });
    if (body.dinner) extra(body.dinner);
  }, '*api/*'); };
  await only(ROOMY, (d) => { for (const k in d.week) delete d.week[k]; d.week['2026-10-23'] = ROOMY; d.tonight = null; });
  await open('/?view=home'); await sleep(500); await shoot('roomy-home');
  const roomy = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('.evb .n, .dinner .lab + div')].map((t) => ({ whole: t.scrollHeight <= t.clientHeight + 1, h: t.offsetHeight })))`));
  ok('long text: a week card with room shows the whole title and dinner name', roomy.length === 2 && roomy.every((t) => t.whole && t.h > 50), JSON.stringify(roomy));
  await open('/?view=month'); await ev(`document.querySelector('.cell[aria-label^="Thursday, October 22"]').click()`); await wait(`!!document.querySelector('.adc')`, 'roomy all-day'); await sleep(800); await shoot('roomy-day');
  ok('long text: an all-day title uses the room left in the strip', await ev(`(() => { const t = document.querySelector('.adc .t'); return t.scrollWidth <= t.clientWidth && document.querySelector('.adc').offsetWidth > 420; })()`));
  await only(ROOMY, (d) => { for (const k in d.week) delete d.week[k]; d.week['2026-10-23'] = 'W'.repeat(80); d.tonight = null; });
  await open('/?view=home'); await sleep(500);
  ok('long text: a dinner name that cannot fit is cut with an ellipsis, not mid-line', await ev(`(() => { const t = document.querySelector('.dinner .lab + div'), d = t.parentNode; return d.scrollHeight <= d.clientHeight + 1 && t.scrollHeight > t.clientHeight; })()`));
  await only(HUGE, () => {});
  await open('/?view=month'); await ev(`document.querySelector('.cell[aria-label^="Thursday, October 22"]').click()`); await wait(`!!document.querySelector('.adc')`, 'huge all-day');
  await ev(`document.querySelector('.adc').click()`); await wait(`!!document.querySelector('.sheet h2')`, 'huge sheet');
  const reach = () => ev(`(() => { const s = document.querySelector('.sheet').getBoundingClientRect(), b = [...document.querySelectorAll('.sheet .act')]; return b.length > 0 && b.every((x) => x.getBoundingClientRect().bottom <= s.bottom) && document.querySelector('.sheet h2').scrollHeight > document.querySelector('.sheet h2').clientHeight; })()`);
  await sleep(800); await shoot('huge-sheet');
  ok('long text: a huge title scrolls and the sheet keeps its buttons', await reach());
  await clickText('Edit', '.sheet .act'); await wait(`(document.querySelector('.sheet h2') || {}).textContent === 'Edit event'`, 'edit sheet');
  ok('the edit sheet keeps its close button at the right edge', await ev(`(() => { const s = document.querySelector('.sheet').getBoundingClientRect(), x = document.querySelector('.sheet h2').parentNode.lastElementChild.getBoundingClientRect(); return s.right - x.right < 40; })()`));
  await clickText('Cancel', '.sheet .act'); await wait(`!!document.querySelector('.sheet .kv')`, 'back to the event sheet');
  await clickText('Delete', '.sheet .act'); await wait(`document.querySelector('.sheet h2').textContent.startsWith('Delete')`, 'huge delete question');
  ok('long text: the delete question keeps its buttons too', await reach());
  await unpatch();
  await open('/?view=list&list=nope');
  ok('a view that cannot be built shows a message, not a blank screen', (await ev(`document.body.textContent.includes('Something went wrong')`)));
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await open('/?display=nope');
  ok('server errors at start show a message that is scaled to the screen', (await ev(`document.body.textContent.includes('Starting up')`)) && Math.abs((await ev(`document.getElementById('stage').getBoundingClientRect().width`)) - 1920) < 2);
  await send('Emulation.clearDeviceMetricsOverride');
  if (died) throw new Error(died + ' (ports in use?)'); // results above are not trustworthy
} catch (e) {
  console.error('e2e could not complete:', e.message);
  pageErrs.forEach((x) => console.error('  page error: ' + x)); // a step that timed out: did the page throw?
  fails++;
} finally { cleanup(); }
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
