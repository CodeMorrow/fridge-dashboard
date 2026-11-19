import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { server, resetLists } from '../src/index.js';

let base;
before(() => new Promise((r) => server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); })));
after(() => server.close());
beforeEach(() => resetLists());

test('health', async () => assert.equal((await (await fetch(`${base}/api/health`)).json()).ok, true));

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
  assert.deepEqual(r.events.map((e) => e.id), ['e90']);
  assert.equal((await fetch(`${base}/api/calendar?from=2026-10-01`)).status, 400);
  assert.equal((await fetch(`${base}/api/calendar?from=2026-01-01&to=2026-12-31`)).status, 400);
});

const call = (method, path, body) => fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const items = async (list) => (await (await fetch(`${base}/api/state`)).json()).lists[list].items;

test('list items: add, check, rename, due, delete', async () => {
  const add = await call('POST', '/api/lists/groceries/items', { content: '  Oat milk ' });
  assert.equal(add.status, 201);
  const item = await add.json();
  assert.equal(item.content, 'Oat milk');
  assert.equal((await call('POST', `/api/lists/groceries/items/${item.id}/check`)).status, 200);
  assert.equal((await items('groceries')).find((i) => i.id === item.id).checked, true);
  await call('POST', `/api/lists/groceries/items/${item.id}/uncheck`);
  assert.equal((await call('PATCH', `/api/lists/groceries/items/${item.id}`, { content: 'Oats' })).status, 200);
  assert.equal((await items('groceries')).find((i) => i.id === item.id).content, 'Oats');
  assert.equal((await call('DELETE', `/api/lists/groceries/items/${item.id}`)).status, 200);
  assert.equal((await items('groceries')).some((i) => i.id === item.id), false);
});

test('list validation: bad content, unknown item, due only on todos', async () => {
  assert.equal((await call('POST', '/api/lists/groceries/items', { content: '   ' })).status, 400);
  assert.equal((await call('POST', '/api/lists/groceries/items', { content: 'x'.repeat(201) })).status, 400);
  assert.equal((await call('POST', '/api/lists/groceries/items/nope/check')).status, 404);
  assert.equal((await call('PATCH', '/api/lists/groceries/items/g1', { due: '2026-10-22' })).status, 400);
  assert.equal((await call('PATCH', '/api/lists/todos/items/t1', { due: '2026-10-22' })).status, 200);
  assert.equal((await call('PATCH', '/api/lists/todos/items/t1', { due: 'tomorrow' })).status, 400);
  assert.equal((await fetch(`${base}/api/lists/groceries/items`, { method: 'POST', body: '{bad' })).status, 400);
});

test('sections: items carry sectionId, can be added into and moved between stores; unknown sections refused', async () => {
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.deepEqual(state.lists.groceries.sections.map((s) => s.name), ['Hy-Vee', 'Costco', "Trader Joe's"]);
  assert.equal(state.lists.groceries.viewStyle, 'list');
  const add = await call('POST', '/api/lists/groceries/items', { content: 'Rice', sectionId: 's2' });
  assert.equal(add.status, 201);
  const item = await add.json();
  assert.equal(item.sectionId, 's2');
  assert.equal((await call('PATCH', `/api/lists/groceries/items/${item.id}`, { sectionId: 's3' })).status, 200);
  assert.equal((await items('groceries')).find((i) => i.id === item.id).sectionId, 's3');
  assert.equal((await call('PATCH', `/api/lists/groceries/items/${item.id}`, { sectionId: null })).status, 200);
  assert.equal((await call('POST', '/api/lists/groceries/items', { content: 'Rice', sectionId: 'nope' })).status, 400);
  assert.equal((await call('PATCH', `/api/lists/groceries/items/${item.id}`, { sectionId: 7 })).status, 400);
  assert.equal((await call('POST', '/api/lists/groceries/items', { content: 'Plain' })).status, 201); // no section is fine
});
