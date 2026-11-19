import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { server } from '../src/index.js';

let base;
before(() => new Promise((r) => server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); })));
after(() => server.close());

test('health', async () => assert.deepEqual(await (await fetch(`${base}/api/health`)).json(), { ok: true }));

test('state matches the contract shape', async () => {
  const s = await (await fetch(`${base}/api/state`)).json();
  assert.equal(s.weather.daily.length, 10);
  for (const k of ['now', 'calendar', 'lists', 'dinner', 'countdowns', 'headsUp', 'stale', 'updatedAt']) assert.ok(k in s, k);
  assert.ok('groceries' in s.lists && 'todos' in s.lists);
});

test('display profile found and unknown 404s', async () => {
  assert.equal((await (await fetch(`${base}/api/display/fridge`)).json()).layout, 'C');
  assert.equal((await fetch(`${base}/api/display/nope`)).status, 404);
});

test('static path traversal is refused', async () => {
  const res = await fetch(`${base}/..%2F..%2Fpackage.json`);
  assert.ok([403, 404].includes(res.status));
});

test('calendar range filters events and rejects bad ranges', async () => {
  const r = await (await fetch(`${base}/api/calendar?from=2026-10-31&to=2026-10-31`)).json();
  assert.deepEqual(r.events.map((e) => e.id), ['e5']);
  assert.equal((await fetch(`${base}/api/calendar?from=2026-10-01`)).status, 400);
  assert.equal((await fetch(`${base}/api/calendar?from=2026-01-01&to=2026-12-31`)).status, 400);
});
