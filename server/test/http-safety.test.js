import { test, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { server, resetLists, resetWriteBudget, writeAllowed, writeBudgetSize, publicError } from '../src/index.js';
import { resetProblemLog } from '../src/log.js';
import { config } from '../src/config.js';

let port;
before(() => new Promise((r) => server.listen(0, '127.0.0.1', () => { port = server.address().port; r(); })));
after(() => server.close());
beforeEach(() => { resetLists(); resetWriteBudget(); });

const H = { 'x-dashboard': '1', 'content-type': 'application/json' };
const raw = (path, { method = 'GET', headers = {}, body, chunks } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: d })); });
  r.on('error', reject);
  if (chunks) { chunks.forEach((c) => r.write(c)); r.end(); } else r.end(body);
});
const state = async () => JSON.parse((await raw('/api/state')).body);

test('Host header must be well formed: junk that merely starts like an IP or a bracket is refused', async () => {
  for (const host of ['[x]evil.com', 'evil.com@127.0.0.1', '127.0.0.1 evil.com', '127.0.0.1:8080/evil', '[::1]evil.com']) {
    assert.equal((await raw('/api/state', { headers: { host } })).status, 403, JSON.stringify(host));
  }
  assert.equal((await raw('/api/state', { headers: { host: '192.168.2.20:8080' } })).status, 200);
  assert.equal((await raw('/api/state', { headers: { host: '[::1]:8080' } })).status, 200);
});

test('a path that is no URL is a 400 without a stack trace in the log', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  for (const path of ['//', '///', '//:x']) assert.equal((await raw(path)).status, 400, path);
  assert.equal(log.mock.callCount(), 0);
  assert.equal((await raw('/api/health')).status, 200);
});

test('a chunked body without a JSON content type is refused like any other', async () => {
  const r = await raw('/api/lists/groceries/items', { method: 'POST', headers: { 'x-dashboard': '1', 'content-type': 'text/plain', 'transfer-encoding': 'chunked' }, chunks: ['{"content":', '"Chunked"}'] });
  assert.equal(r.status, 415);
  assert.equal((await state()).lists.groceries.items.some((i) => i.content === 'Chunked'), false);
});

test('an oversized body gets a 413 answer (not a dropped connection)', async () => {
  const r = await raw('/api/lists/groceries/items', { method: 'POST', headers: H, body: JSON.stringify({ content: 'x'.repeat(11_000) }) });
  assert.equal(r.status, 413);
});

test('a client that starts a request and never finishes it is cut off', async () => {
  const [rt, ht] = [server.requestTimeout, server.headersTimeout];
  // Production: 15 s to receive a whole request, 10 s for its headers (Node needs request >= headers). Shortened so the test is quick.
  server.headersTimeout = 1000;
  server.requestTimeout = 1500;
  try {
    const closed = await new Promise((resolve) => {
      const s = net.connect(port, '127.0.0.1', () => s.write('POST /api/lists/groceries/items HTTP/1.1\r\nHost: 127.0.0.1\r\nx-dashboard: 1\r\ncontent-type: application/json\r\ncontent-length: 100\r\n\r\n{"content":'));
      const t = setTimeout(() => { s.destroy(); resolve(false); }, 7000);
      s.resume(); // read the server's 408 reply; an unread socket never reports that it was closed
      s.on('close', () => { clearTimeout(t); resolve(true); });
      s.on('error', () => {});
    });
    assert.equal(closed, true);
  } finally { server.requestTimeout = rt; server.headersTimeout = ht; }
  assert.equal(server.requestTimeout, 15_000); // the production values are what the file sets
  assert.equal(server.headersTimeout, 10_000);
  assert.equal(server.maxConnections, 200);
});

test('an empty edit is refused and changes nothing; due dates must be real dates', async () => {
  assert.equal((await raw('/api/lists/groceries/items/g1', { method: 'PATCH', headers: H, body: '{}' })).status, 400);
  assert.equal((await raw('/api/lists/groceries/items/g1', { method: 'PATCH', headers: H, body: '{"unknown":1}' })).status, 400);
  assert.equal((await raw('/api/lists/todos/items/t1', { method: 'PATCH', headers: H, body: '{"due":"2026-02-31"}' })).status, 400);
  assert.equal((await raw('/api/lists/todos/items/t1', { method: 'PATCH', headers: H, body: '{"due":"2026-10-30"}' })).status, 200);
});

test('a client can only make so many changes a minute; reads are not limited', async () => {
  if (!process.env.WRITE_LIMIT) assert.equal(config.writeLimit, 60); // default: a household ticking off a whole list at the frame, still a brake on a runaway client
  const limit = config.writeLimit;
  config.writeLimit = 3;
  try {
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await raw('/api/lists/groceries/items/g1/check', { method: 'POST', headers: { 'x-dashboard': '1' } })).status);
    assert.deepEqual(codes, [200, 200, 200, 429, 429]);
    const over = await raw('/api/lists/groceries/items/g1/check', { method: 'POST', headers: { 'x-dashboard': '1' } });
    assert.equal(JSON.parse(over.body).error, 'Too many changes, wait a moment'); // shown as is, so the page can say why rather than a generic failure
    assert.equal((await raw('/api/state')).status, 200);
    assert.equal((await raw('/api/lists/groceries/items/g1/check', { method: 'POST' })).status, 403); // forged requests never reach the budget
  } finally { config.writeLimit = limit; }
});

test('calendar windows have their own, looser per-client budget, apart from changes', async () => {
  const limit = config.writeLimit;
  config.writeLimit = 3;
  try {
    const codes = [];
    for (let i = 1; i <= 8; i++) codes.push((await raw(`/api/calendar?from=2026-10-0${i}&to=2026-10-20`)).status);
    assert.deepEqual(codes, [200, 200, 200, 200, 200, 200, 429, 429]); // twice the change limit
    assert.equal((await raw('/api/calendar?from=2026-10-01&to=2026-09-01')).status, 400); // a bad range is refused before it spends anything
    assert.equal((await raw('/api/lists/groceries/items/g1/check', { method: 'POST', headers: { 'x-dashboard': '1' } })).status, 200); // changes still allowed
  } finally { config.writeLimit = limit; }
});

// the write budget runs on the monotonic clock; tests move it by hand
const fakeClock = () => { const c = { t: 1_000_000 }; mock.method(performance, 'now', () => c.t); return c; };

test('the write budget forgets idle clients without scanning everyone (bounded memory)', () => {
  const clock = fakeClock();
  try {
    for (let i = 0; i < 50; i++) assert.ok(writeAllowed('10.0.0.' + i));
    assert.equal(writeBudgetSize(), 50);
    clock.t += 61_000;
    assert.ok(writeAllowed('10.0.1.1'));
    assert.equal(writeBudgetSize(), 1); // the 50 idle clients are gone
  } finally { mock.restoreAll(); }
});

test('the write budget also forgets idle clients that sit behind one that came back (a writer moves to the end)', () => {
  const clock = fakeClock();
  try {
    assert.ok(writeAllowed('10.0.3.1')); // first in the map...
    for (let i = 0; i < 20; i++) assert.ok(writeAllowed('10.0.4.' + i));
    clock.t += 30_000;
    assert.ok(writeAllowed('10.0.3.1')); // ...writes again, so it must move behind the 20 that go idle
    clock.t += 31_000;
    assert.ok(writeAllowed('10.0.5.1'));
    assert.equal(writeBudgetSize(), 2); // only the returning client and the new one are left
  } finally { mock.restoreAll(); }
});

test('the error handler copes with a response that has no socket (no crash, still answers)', async () => {
  const req = { method: 'POST', url: '/api/lists/groceries/items', socket: { remoteAddress: '10.0.6.1' }, headers: { host: '127.0.0.1', 'x-dashboard': '1', 'content-length': '5', 'content-type': 'text/plain' } };
  let done;
  const ended = new Promise((r) => { done = r; });
  const res = { socket: null, destroyed: false, writeHead(s) { this.status = s; }, setHeader() {}, once() {}, end() { done(); } };
  server.emit('request', req, res); // readBody refuses the body (415), so the catch block runs with res.socket === null
  await Promise.race([ended, new Promise((r) => setTimeout(r, 1000))]);
  assert.equal(res.status, 415);
});

test('a wall clock stepped backwards does not lock clients out of the write budget', () => {
  const clock = fakeClock();
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-19T12:00:00Z') });
  const limit = config.writeLimit;
  config.writeLimit = 2;
  try {
    assert.ok(writeAllowed('10.0.2.1'));
    assert.ok(writeAllowed('10.0.2.1'));
    assert.equal(writeAllowed('10.0.2.1'), false);
    mock.timers.setTime(Date.parse('2026-11-19T11:00:00Z')); // NTP steps the clock back an hour
    clock.t += 61_000; // ...while a minute really passes
    assert.ok(writeAllowed('10.0.2.1'));
  } finally { config.writeLimit = limit; mock.timers.reset(); mock.restoreAll(); }
});

test('cross-origin preflights are refused and no CORS headers are ever sent', async () => {
  const r = await raw('/api/lists/groceries/items', { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'x-dashboard,content-type' } });
  assert.equal(r.status, 403);
  assert.ok(!Object.keys(r.headers).some((h) => h.startsWith('access-control-')));
  const ok = await raw('/api/state', { headers: { origin: 'https://evil.example' } });
  assert.ok(!Object.keys(ok.headers).some((h) => h.startsWith('access-control-'))); // a page elsewhere can't read the answer either
});

test('static file requests cannot escape web/dist', async () => {
  for (const p of ['/%2e%2e/%2e%2e/package.json', '/..%5C..%5Cpackage.json', '/%00', '//etc/passwd', '/api/../../package.json', '/%252e%252e/package.json', '/....//package.json']) {
    const r = await raw(p);
    assert.ok([400, 404].includes(r.status), `${p} -> ${r.status}`);
    assert.ok(!/"name": "fridge-dashboard"/.test(r.body));
  }
});

test('a body that is a JSON object with dangerous keys cannot pollute anything', async () => {
  const r = await raw('/api/lists/groceries/items', { method: 'POST', headers: H, body: '{"content":"Safe","__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}' });
  assert.equal(r.status, 201);
  assert.equal({}.polluted, undefined);
});

test('a 502 or 503 answers with fixed text and logs the upstream detail (it can quote a calendar id)', () => {
  const quiet = console.error, seen = [];
  console.error = (...a) => seen.push(a.join(' '));
  try {
    assert.equal(publicError(Object.assign(new Error('google: Not Found: secret-cal-id@group.calendar.google.com'), { status: 502 })), "Google or Todoist didn't answer");
    assert.equal(publicError(Object.assign(new Error('sections unavailable: todoist: Forbidden'), { status: 503 })), "Google or Todoist didn't answer"); // a 503 (nothing was sent) carries Todoist's text too
    assert.equal(seen.length, 2);
    assert.match(seen[0], /^upstream: google: Not Found: secret-cal-id/);
    assert.equal(publicError(Object.assign(new Error('Too many changes, wait a moment'), { status: 429 })), 'Too many changes, wait a moment'); // our own text is shown as is
  } finally { console.error = quiet; resetProblemLog(); }
});
