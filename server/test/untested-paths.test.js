// Direct tests for paths that were only covered indirectly (or not at all): readCapped, clearDue, the whole-feed calendar
// fallback, MOCK_NOW parsing, and HEAD on static files.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { readCapped, getText } from '../src/http-util.js';
import { createTodoist } from '../src/adapters/todoist.js';
import { parseIcs, expand } from '../src/adapters/calendar-ics.js';
import { server } from '../src/index.js';

const streamOf = (chunks, headers = {}) => {
  let cancelled = false;
  const res = new Response(new ReadableStream({
    pull(c) { const x = chunks.shift(); x ? c.enqueue(x) : c.close(); },
    cancel() { cancelled = true; },
  }), { headers });
  return { res, wasCancelled: () => cancelled };
};
const bytes = (n) => new Uint8Array(n).fill(97);

test('readCapped: a declared content-length over the cap is refused before reading the body', async () => {
  const { res, wasCancelled } = streamOf([bytes(10)], { 'content-length': '5000' });
  await assert.rejects(readCapped(res, 100, 'feed'), /feed too large/);
  assert.equal(res.bodyUsed, false); // never touched the body
  assert.equal(wasCancelled(), false);
});

test('readCapped: with no content-length, a body that grows past the cap is cancelled mid-download', async () => {
  const { res, wasCancelled } = streamOf([bytes(60), bytes(60), bytes(60)]);
  await assert.rejects(readCapped(res, 100), /response too large/);
  assert.equal(wasCancelled(), true);
});

test('readCapped: exactly at the cap is fine, and a multi-byte character split across chunks decodes whole', async () => {
  assert.equal((await readCapped(streamOf([bytes(100)]).res, 100)).length, 100);
  const euro = new TextEncoder().encode('€'); // 3 bytes
  assert.equal(await readCapped(streamOf([euro.slice(0, 1), euro.slice(1)]).res, 100), '€');
});

// a Todoist stand-in that records calls; `honors` says which clearing attempts really remove the due date
const fakeApi = (honors) => {
  const calls = []; let due = { date: '2026-10-22' };
  const fetchFn = async (url, init) => {
    const path = new URL(url).pathname.replace('/api/v1', '');
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push(init.method + ' ' + path + (body ? ' ' + JSON.stringify(body) : ''));
    if (init.method === 'POST' && body && (('due_string' in body && honors.string) || ('due' in body && honors.nul))) due = null;
    return init.method === 'GET' ? new Response(JSON.stringify({ id: 't1', due })) : new Response(null, { status: 204 });
  };
  return { calls, td: createTodoist({ token: 'tok', fetchFn }) };
};

test('clearDue: "no date" working means one write and one read-back, no null retry', async () => {
  const { calls, td } = fakeApi({ string: true });
  await td.clearDue('t1');
  assert.deepEqual(calls, ['POST /tasks/t1 {"due_string":"no date"}', 'GET /tasks/t1']);
});

test('clearDue: falls back to due:null when "no date" is ignored, and fails with 502 when neither works', async () => {
  const a = fakeApi({ nul: true });
  await a.td.clearDue('t1');
  assert.deepEqual(a.calls, ['POST /tasks/t1 {"due_string":"no date"}', 'GET /tasks/t1', 'POST /tasks/t1 {"due":null}', 'GET /tasks/t1']);
  const b = fakeApi({});
  await assert.rejects(b.td.clearDue('t1'), (e) => e.status === 502 && !/tok/.test(e.message));
});

const ev = (uid, extra = '') => `BEGIN:VEVENT\nUID:${uid}\nDTSTAMP:20260801T000000Z\nDTSTART:20261120T150000Z\nDTEND:20261120T160000Z\n${extra}SUMMARY:${uid}\nEND:VEVENT`;
const cal = (...p) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...p, 'END:VCALENDAR'].join('\n');
const titles = (text) => expand(parseIcs(text), '2026-11-20', '2026-11-20', 'X').map((e) => e.title);

test('whole-feed fallback: unreadable blocks are dropped one by one; a feed where every event is unreadable throws', () => {
  const quiet = console.warn; console.warn = () => {};
  try {
    assert.deepEqual(titles(cal(ev('a'), ev('b', 'NO COLON HERE\n'), ev('c'))).sort(), ['a', 'c']);
    assert.throws(() => parseIcs(cal(ev('x', 'NO COLON HERE\n'), ev('y', 'ALSO BAD\n'))), /could not be read/);
  } finally { console.warn = quiet; }
});

// --- HTTP: HEAD on static files ---
let base;
before(() => new Promise((r) => server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); })));
after(() => server.close());

test('HEAD on static paths is answered 405 today (only GET serves files)', async () => {
  for (const p of ['/', '/index.html', '/nope.js']) assert.equal((await fetch(base + p, { method: 'HEAD' })).status, 405, p);
});

// --- MOCK_NOW, read per request by /api/state only ---
const start = (port, env) => new Promise((resolve, reject) => {
  const p = spawn(process.execPath, ['--import', fileURLToPath(new URL('./fixtures/stub-fetch.mjs', import.meta.url)), fileURLToPath(new URL('../src/index.js', import.meta.url))],
    { env: { ...process.env, NODE_ENV: 'test', PORT: String(port), ICAL_URLS: 'Fam=https://x.test/a.ics', ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  p.once('error', reject);
  p.once('exit', (c) => reject(new Error(`server exited (${c}); is port ${port} busy?`)));
  p.stdout.on('data', (d) => /fridge-dashboard on/.test(d) && resolve(p));
});
const stop = async (p) => { if (p.exitCode === null && p.signalCode === null) { p.kill(); await once(p, 'exit'); } };

test('/api/calendar says when a calendar is missing from the range, and when none could be read', async () => {
  const ask = async (port, urls) => {
    const p = await start(port, { ICAL_URLS: urls });
    try { const r = await (await fetch(`http://127.0.0.1:${port}/api/calendar?from=2026-10-01&to=2026-10-31`)).json(); return [r.down, r.partial, typeof r.stale]; } finally { await stop(p); }
  };
  assert.deepEqual(await ask(28451, 'Fam=https://x.test/a.ics'), [false, false, 'boolean']);
  assert.deepEqual(await ask(28452, 'Fam=https://x.test/a.ics,Other=https://x.test/down.ics'), [false, true, 'boolean']);
  assert.deepEqual(await ask(28453, 'Fam=https://x.test/down.ics'), [true, true, 'boolean']);
});

test('/api/state says when a calendar is missing', async () => {
  const ask = async (port, urls) => {
    const p = await start(port, { ICAL_URLS: urls });
    try { return (await (await fetch(`http://127.0.0.1:${port}/api/state`)).json()).partial.calendar; } finally { await stop(p); }
  };
  assert.equal(await ask(28454, 'Fam=https://x.test/a.ics'), false);
  assert.equal(await ask(28455, 'Fam=https://x.test/a.ics,Other=https://x.test/down.ics'), true);
});

test('MOCK_NOW: a valid value pins "now"', async () => {
  const p = await start(28441, { MOCK_NOW: '2026-11-01T10:00:00Z' });
  try {
    const s = await (await fetch('http://127.0.0.1:28441/api/state')).json();
    assert.equal(s.now, '2026-11-01T10:00:00Z');
  } finally { await stop(p); }
});

test('MOCK_NOW: an invalid value gives 500 on /api/state only; health still answers', async () => {
  const p = await start(28442, { MOCK_NOW: 'not-a-date' });
  try {
    assert.equal((await fetch('http://127.0.0.1:28442/api/state')).status, 500);
    assert.equal((await fetch('http://127.0.0.1:28442/api/health')).status, 200);
  } finally { await stop(p); }
});

test('cold start with a hung upstream: /api/state answers inside the page\'s 10 s, marked stale', async () => {
  const p = await start(28443, { STUB_FETCH: 'hang' });
  try {
    const t = Date.now();
    const s = await (await fetch('http://127.0.0.1:28443/api/state')).json();
    assert.ok(Date.now() - t < 9000, 'took ' + (Date.now() - t) + ' ms');
    assert.equal(s.stale.calendar, true);
    assert.deepEqual(s.calendar.events, []);
    assert.deepEqual(Object.keys(s.lists).sort(), ['groceries', 'todos']);
  } finally { await stop(p); }
});

test('a HOST this machine does not have stops the server with one clear line, not a stack trace', () => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../src/index.js', import.meta.url))], { env: { ...process.env, NODE_ENV: 'test', PORT: '28441', HOST: '192.0.2.1' }, encoding: 'utf8', timeout: 10_000 });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^cannot start: listen on 192\.0\.2\.1:28441 failed \(EADDRNOTAVAIL\): HOST is not one of this machine's addresses/);
});

test('getText: a failed fetch, a non-2xx and an oversized body are errors named after the source, never the URL', async () => {
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async (u) => { throw new Error('connect failed ' + u); };
    await assert.rejects(getText('https://secret.example/abc', 'calendar', 100), (e) => e.message === 'calendar fetch failed');
    globalThis.fetch = async () => new Response('x', { status: 404 });
    await assert.rejects(getText('https://secret.example/abc', 'calendar', 100), /^Error: calendar HTTP 404$/);
    globalThis.fetch = async () => new Response('x'.repeat(200));
    await assert.rejects(getText('https://secret.example/abc', 'calendar', 100), /calendar too large/);
    globalThis.fetch = async () => new Response('ok');
    assert.equal(await getText('https://secret.example/abc', 'calendar', 100), 'ok');
  } finally { globalThis.fetch = real; }
});

test('a dinner file left by an earlier process with the same id is not read', () => {
  const script = `import { writeFileSync, existsSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
    const f = join(tmpdir(), 'fridge-dinners-' + process.pid + '.json'); writeFileSync(f, '{"2026-01-01":"Old"}');
    await import(${JSON.stringify(new URL('../src/index.js', import.meta.url).href)}); process.exit(existsSync(f) ? 1 : 0);`;
  const env = { ...process.env, NODE_ENV: 'test' }; delete env.DINNERS_FILE;
  assert.equal(spawnSync(process.execPath, ['--input-type=module', '-e', script], { env, timeout: 10000 }).status, 0);
});

test('a DINNERS_FILE named by the caller is not removed at start', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'fridge-keep-')), 'd.json');
  writeFileSync(f, '{}');
  const script = `await import(${JSON.stringify(new URL('../src/index.js', import.meta.url).href)}); process.exit(0);`;
  assert.equal(spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, NODE_ENV: 'test', DINNERS_FILE: f }, timeout: 10000 }).status, 0);
  assert.ok(existsSync(f));
  rmSync(dirname(f), { recursive: true });
});
