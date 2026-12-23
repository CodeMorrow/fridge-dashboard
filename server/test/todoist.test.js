import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createTodoist } from '../src/adapters/todoist.js';
import { createTodoistLists } from '../src/lists.js';
import { parseTodoist } from '../src/config.js';
import { resetProblemLog } from '../src/log.js';

const TOKEN = 'tok_secret_123';
const json = (status, body) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// A tiny in-memory stand-in for Todoist API v1 (the shapes follow the official reference: results/next_cursor, items for completed, 204 on close).
function fakeTodoist() {
  const f = { tasks: [], completed: [], sections: [], viewStyle: 'board', calls: [], fail: null, clearByString: true, clearByNull: true, rate429: 0, n: 100, pageSize: 2 };
  const task = (id, content, project, extra = {}) => ({ id, content, project_id: project, child_order: 0, due: null, checked: false, ...extra });
  f.seed = (id, content, project, extra) => f.tasks.push(task(id, content, project, extra));
  f.fetch = async (url, init) => {
    const u = new URL(url), path = u.pathname.replace('/api/v1', ''), method = init.method;
    f.calls.push(`${method} ${path}${u.search}`);
    init.signal?.throwIfAborted(); // like real fetch: a request whose deadline already passed never goes out
    if (f.fail) throw new Error('network down https://secret.example/' + TOKEN);
    if (init.headers.authorization !== 'Bearer ' + TOKEN) return json(401, { error: 'Unauthorized', http_code: 401 });
    if (f.rate429 > 0) { f.rate429--; return json(429, { error: 'Rate limit exceeded', error_extra: { retry_after: f.retryAfter ?? 0.01 } }); }
    const body = init.body ? JSON.parse(init.body) : {};
    if (method === 'GET' && path === '/sections') return json(200, { results: f.sections.filter((s) => s.project_id === u.searchParams.get('project_id')), next_cursor: null });
    const gm = path.match(/^\/tasks\/([^/]+)$/);
    if (gm && method === 'GET') { const g = f.tasks.find((x) => x.id === gm[1]); return g ? json(200, g) : json(404, { error: 'Task not found' }); }
    const pm = path.match(/^\/projects\/([^/]+)$/);
    if (pm && method === 'GET') return json(200, { id: pm[1], name: 'P', view_style: f.viewStyle });
    if (method === 'GET' && path === '/projects') return json(200, { results: [{ id: 'pg', name: 'Groceries' }, { id: 'pt', name: 'To-dos' }], next_cursor: null });
    if (method === 'GET' && path === '/tasks') {
      const all = f.tasks.filter((t) => t.project_id === u.searchParams.get('project_id'));
      const from = Number(u.searchParams.get('cursor') || 0);
      const page = all.slice(from, from + f.pageSize);
      return json(200, { results: page, next_cursor: from + f.pageSize < all.length ? String(from + f.pageSize) : null });
    }
    if (method === 'GET' && path === '/tasks/completed/by_completion_date') {
      f.lastCompletedQuery = Object.fromEntries(u.searchParams);
      if (f.failCompleted) return json(403, { error: 'forbidden' });
      return json(200, { items: f.completed.filter((c) => c.project_id === u.searchParams.get('project_id')) }); // next_cursor omitted at the end
    }
    if (method === 'POST' && path === '/tasks') { const t = task('t' + f.n++, body.content, body.project_id, { section_id: body.section_id || null }); f.tasks.push(t); return json(200, t); }
    const m = path.match(/^\/tasks\/([^/]+)(?:\/(close|reopen|move))?$/);
    if (m) {
      const t = f.tasks.find((x) => x.id === m[1]);
      if (method === 'POST' && m[2] === 'close') { f.tasks.splice(f.tasks.indexOf(t), 1); f.completed.push({ task_id: t.id, id: 'completion-' + t.id, content: t.content, project_id: t.project_id, section_id: t.section_id || null }); return new Response(null, { status: 204 }); }
      if (method === 'POST' && m[2] === 'move') { t.section_id = body.section_id || null; return json(200, t); }
      if (method === 'POST' && m[2] === 'reopen') { const c = f.completed.find((x) => x.task_id === m[1]); f.completed.splice(f.completed.indexOf(c), 1); f.tasks.push(task(c.task_id, c.content, c.project_id, { section_id: c.section_id || null })); return new Response(null, { status: 204 }); }
      if (method === 'DELETE') { f.tasks.splice(f.tasks.indexOf(t), 1); return new Response(null, { status: 204 }); }
      if (method === 'POST' && !m[2]) {
        if (!t) return json(404, { error: 'Task not found', http_code: 404 });
        if (body.content) t.content = body.content;
        if ((body.due_date || '').includes('T') || (body.due_datetime && !body.due_datetime.includes('T'))) return json(400, { error: 'Bad due' });
        if (body.due_date) t.due = { date: body.due_date, is_recurring: false };
        if (body.due_string && body.due_string !== 'no date') t.due = { date: body.due_datetime || body.due_date, string: body.due_string, lang: body.due_lang, is_recurring: true }; // as the real API answered, 2026-12-22
        if (body.due_string === 'no date' && f.clearByString) t.due = null;
        if ('due' in body && body.due === null && f.clearByNull) t.due = null;
        return json(200, t);
      }
    }
    return json(404, { error: 'unknown route' });
  };
  return f;
}

const NOW = () => Date.parse('2026-10-21T12:00:00-05:00');
function setup(f) {
  const td = createTodoist({ token: TOKEN, fetchFn: (u, i) => f.fetch(u, i) }); // late-bound: tests may swap f.fetch afterwards
  return { td, lists: createTodoistLists(td, { groceries: 'pg', todos: 'pt' }, NOW) };
}

test('adapter: Bearer auth, cursor pagination, completed uses since/until and the items key', async () => {
  const f = fakeTodoist();
  ['a', 'b', 'c', 'd', 'e'].forEach((id) => f.seed(id, id.toUpperCase(), 'pg'));
  f.seed('z', 'other project', 'pt');
  const { td } = setup(f);
  assert.deepEqual((await td.activeTasks('pg')).map((t) => t.id), ['a', 'b', 'c', 'd', 'e']); // 3 pages of 2
  assert.equal(f.calls.filter((c) => c.includes('GET /tasks?')).length, 3);
  await td.completedBetween('pg', Date.parse('2026-10-21T00:00:00-05:00'), Date.parse('2026-10-22T00:00:00-05:00'));
  assert.equal(f.lastCompletedQuery.since, '2026-10-21T05:00:00.000Z');
  assert.equal(f.lastCompletedQuery.until, '2026-10-22T05:00:00.000Z');
  const bad = createTodoist({ token: 'wrong', fetchFn: f.fetch });
  await assert.rejects(bad.activeTasks('pg'), (e) => e.status === 401 && !e.message.includes('wrong'));
});

test('adapter: a rate-limit retry waits at most 3 seconds, however long Todoist asks', async () => {
  const f = fakeTodoist();
  f.seed('a', 'A', 'pg');
  f.rate429 = 1;
  f.retryAfter = 100; // Todoist says "come back in 100 s"
  const { td } = setup(f);
  const waits = [];
  const real = globalThis.setTimeout;
  mock.method(globalThis, 'setTimeout', (fn, ms, ...a) => { waits.push(ms); return real(fn, 0, ...a); }); // record the wait, don't sit through it
  try { assert.equal((await td.activeTasks('pg')).length, 1); } finally { mock.restoreAll(); }
  assert.deepEqual(waits, [3000]); // capped at 3 s, not the 100 s asked for (and well inside the page's own timeout)
});

test('adapter: lists projects for the setup helper', async () => {
  const { td } = setup(fakeTodoist());
  assert.deepEqual((await td.projects()).map((p) => p.name), ['Groceries', 'To-dos']);
});

test('adapter: one retry on 429, honoring retry_after', async () => {
  const f = fakeTodoist();
  f.seed('a', 'A', 'pg');
  f.rate429 = 1;
  const { td } = setup(f);
  assert.equal((await td.activeTasks('pg')).length, 1);
  assert.equal(f.calls.length, 2);
});

test('lists: open tasks in Todoist order, then today\'s completed tasks struck through; due dates trimmed to a date', async () => {
  const f = fakeTodoist();
  f.seed('a', 'Eggs', 'pg', { child_order: 2 });
  f.seed('b', 'Milk', 'pg', { child_order: 1, due: { date: '2026-10-22T09:00:00' } });
  f.completed.push({ task_id: 'c', id: 'completion-c', content: 'Coffee', project_id: 'pg' });
  const { lists } = setup(f);
  const { value, stale } = await lists.snapshot();
  assert.equal(stale, false);
  assert.deepEqual(value.groceries.items, [
    { id: 'b', content: 'Milk', checked: false, due: '2026-10-22', sectionId: null, parentId: null },
    { id: 'a', content: 'Eggs', checked: false, due: null, sectionId: null, parentId: null },
    { id: 'c', content: 'Coffee', checked: true, due: null, sectionId: null, parentId: null }, // task_id wins over the completion record id
  ]);
  assert.equal(value.groceries.projectId, 'pg');
  assert.deepEqual(value.todos.items, []);
  assert.equal(lists.status(), 'ok');
});

test('lists: sections and the project layout come through; open tasks are grouped in section order; completed keep their section', async () => {
  const f = fakeTodoist();
  f.sections.push({ id: 'sB', name: 'Costco', project_id: 'pg', section_order: 2 }, { id: 'sA', name: 'Hy-Vee', project_id: 'pg', section_order: 1 }, { id: 'sX', name: 'Old', project_id: 'pg', section_order: 3, is_archived: true });
  f.seed('1', 'Bulk rice', 'pg', { section_id: 'sB', child_order: 1 });
  f.seed('2', 'Milk', 'pg', { section_id: 'sA', child_order: 2 });
  f.seed('3', 'Loose item', 'pg', { child_order: 3 });
  f.seed('4', 'Sub of milk', 'pg', { section_id: 'sA', parent_id: '2', child_order: 3 });
  f.completed.push({ task_id: 'd', content: 'Done at Costco', project_id: 'pg', section_id: 'sB' });
  const { lists } = setup(f);
  const g = (await lists.snapshot()).value.groceries;
  assert.equal(g.viewStyle, 'board');
  assert.deepEqual(g.sections, [{ id: 'sA', name: 'Hy-Vee' }, { id: 'sB', name: 'Costco' }]); // ordered, archived dropped
  assert.deepEqual(g.items.map((i) => i.content), ['Milk', 'Sub of milk', 'Bulk rice', 'Loose item', 'Done at Costco']);
  assert.equal(g.items.find((i) => i.content === 'Sub of milk').parentId, '2');
  assert.equal(g.items.at(-1).sectionId, 'sB');
});

test('lists: add into a section, move between sections, move out of all sections; unknown sections are refused', async () => {
  const f = fakeTodoist();
  f.sections.push({ id: 'sA', name: 'Hy-Vee', project_id: 'pg', section_order: 1 }, { id: 'sB', name: 'Costco', project_id: 'pg', section_order: 2 });
  const { lists } = setup(f);
  assert.equal(await lists.sectionOk('groceries', 'sA'), true);
  assert.equal(await lists.sectionOk('groceries', null), true);
  assert.equal(await lists.sectionOk('groceries', 'nope'), false);
  const it = await lists.add('groceries', 'Bread', 'sA');
  assert.equal(it.sectionId, 'sA');
  assert.equal(f.tasks.find((t) => t.id === it.id).section_id, 'sA');
  await lists.patch('groceries', it.id, { sectionId: 'sB' });
  assert.equal(f.tasks.find((t) => t.id === it.id).section_id, 'sB');
  await lists.patch('groceries', it.id, { sectionId: null });
  assert.ok(f.calls.some((c) => c === `POST /tasks/${it.id}/move`));
  assert.equal(f.tasks.find((t) => t.id === it.id).section_id, null);
});

test('lists: made-up ids cannot multiply Todoist requests (forced reloads are rate limited)', async () => {
  const f = fakeTodoist();
  f.seed('a', 'Eggs', 'pg');
  const { lists } = setup(f);
  await lists.snapshot();
  const before = f.calls.length;
  for (let i = 0; i < 20; i++) await assert.rejects(lists.check('groceries', 'bogus' + i, true), (e) => e.status === 404);
  for (let i = 0; i < 20; i++) assert.equal(await lists.sectionOk('groceries', 'nope' + i), false);
  assert.ok(f.calls.length - before <= 8, `used ${f.calls.length - before} upstream calls for 40 bad requests`);
});

test('lists: a refused completed-today read still shows open tasks, and is logged once per list', async () => {
  resetProblemLog();
  const f = fakeTodoist();
  f.failCompleted = true;
  f.seed('a', 'Eggs', 'pg');
  const { lists } = setup(f);
  const log = mock.method(console, 'error', () => {});
  let value;
  mock.timers.enable({ apis: ['Date'], now: Date.now() });
  try {
    for (let i = 0; i < 3; i++) { ({ value } = await lists.snapshot()); mock.timers.tick(60_000); } // past the 55 s cache each time, so load() really reruns
    // past the TTL a poll answers from the old copy and reloads in the background: let those reloads (and their log calls) finish
    for (let i = 0; i < 50 && f.calls.filter((c) => /completed/.test(c)).length < 4; i++) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 50));
  } finally { log.mock.restore(); mock.timers.reset(); }
  assert.deepEqual(value.groceries.items.map((i) => i.content), ['Eggs']);
  assert.equal(f.calls.filter((c) => /completed/.test(c)).length >= 4, true, 'each list reloaded past the cache, so the dedupe was exercised');
  assert.deepEqual(log.mock.calls.map((c) => c.arguments[0]).filter((a) => a.startsWith('todoist done')), ['todoist done groceries:', 'todoist done todos:']);
});

test('lists: when open tasks fail too, only that failure is logged, not a second "done" line', async () => {
  resetProblemLog();
  const f = fakeTodoist();
  f.fail = true;
  f.failCompleted = true;
  const { lists } = setup(f);
  const log = mock.method(console, 'error', () => {});
  try { await lists.snapshot(); } finally { log.mock.restore(); }
  assert.deepEqual(log.mock.calls.map((c) => c.arguments[0]).filter((a) => a.startsWith('todoist done')), []);
  assert.deepEqual(log.mock.calls.map((c) => c.arguments[0]).sort(), ['todoist groceries:', 'todoist todos:']);
});

test('lists: a section created on a phone is picked up without waiting for the 5-minute cache', async () => {
  const f = fakeTodoist();
  const { lists } = setup(f);
  await lists.snapshot(); // meta cached with no sections
  f.sections.push({ id: 'sNew', name: 'Target', project_id: 'pg', section_order: 1 });
  assert.equal(await lists.sectionOk('groceries', 'sNew'), true);
  f.seed('9', 'Socks', 'pg', { section_id: 'sNew' });
  const { value } = await createTodoistLists(createTodoist({ token: TOKEN, fetchFn: f.fetch }), { groceries: 'pg', todos: 'pt' }, NOW).snapshot();
  assert.deepEqual(value.groceries.sections.map((s) => s.name), ['Target']);
});

test('lists: cached for 55 s, refetched after a write', async () => {
  const f = fakeTodoist();
  f.seed('a', 'Eggs', 'pg');
  const { lists } = setup(f);
  await lists.snapshot();
  const after1 = f.calls.length;
  await lists.snapshot();
  assert.equal(f.calls.length, after1);
  const before = f.calls.length;
  const added = await lists.add('groceries', 'Oat milk');
  assert.equal(added.content, 'Oat milk');
  assert.deepEqual(f.calls.slice(before).map((c) => c.split('?')[0]), ['GET /tasks', 'POST /tasks'], 'an add costs one baseline read and the POST');
  const { value } = await lists.snapshot();
  assert.ok(value.groceries.items.some((i) => i.content === 'Oat milk'));
  assert.ok(f.calls.length > after1);
});

test('lists: check closes, uncheck reopens, delete removes', async () => {
  const f = fakeTodoist();
  f.seed('a', 'Eggs', 'pg');
  const { lists } = setup(f);
  await lists.check('groceries', 'a', true);
  assert.ok(f.calls.includes('POST /tasks/a/close'));
  let items = (await lists.snapshot()).value.groceries.items;
  assert.deepEqual(items.map((i) => [i.id, i.checked]), [['a', true]]); // shows as completed today
  await lists.check('groceries', 'a', false);
  assert.ok(f.calls.includes('POST /tasks/a/reopen'));
  await lists.remove('groceries', 'a');
  assert.ok(f.calls.includes('DELETE /tasks/a'));
  items = (await lists.snapshot()).value.groceries.items;
  assert.equal(items.length, 0);
});

test('lists: a task from another project or an unknown id is refused without touching Todoist', async () => {
  const f = fakeTodoist();
  f.seed('a', 'Eggs', 'pg');
  f.seed('z', 'Private to-do', 'pt');
  const { lists } = setup(f);
  await assert.rejects(lists.check('groceries', 'z', true), (e) => e.status === 404);
  await assert.rejects(lists.remove('groceries', 'nope'), (e) => e.status === 404);
  assert.ok(!f.calls.some((c) => c.includes('/close') || c.startsWith('DELETE')));
});

test('lists: a new date for a repeating to-do moves this occurrence and keeps the rule and the time of day', async () => {
  const f = fakeTodoist();
  const due = (date, string, lang = 'en') => ({ due: { date, string, lang, is_recurring: true } });
  f.seed('w', 'Water plants', 'pt', due('2026-10-26', 'jeden montag', 'de'));
  f.seed('t', 'Pills', 'pt', due('2026-10-21T09:00:00', 'every day at 9am'));
  f.seed('z', 'Trash', 'pt', due('2026-10-22T01:00:00Z', 'every day at 8pm')); // a fixed timezone: 8 PM on Oct 21 in Chicago
  f.seed('o', 'Call Mom', 'pt', { due: { date: '2026-10-21', string: '2026-10-21', lang: 'en', is_recurring: false } });
  f.seed('n', 'Someday', 'pt');
  const { lists } = setup(f);
  for (const id of ['w', 't', 'z', 'o', 'n']) assert.deepEqual(await lists.patch('todos', id, { due: '2026-10-24' }), { id, due: '2026-10-24' });
  const get = (id) => f.tasks.find((t) => t.id === id).due;
  assert.deepEqual(get('w'), due('2026-10-24', 'jeden montag', 'de').due);
  assert.deepEqual(get('t'), due('2026-10-24T09:00:00', 'every day at 9am').due);
  assert.deepEqual(get('z'), due('2026-10-25T01:00:00.000Z', 'every day at 8pm').due);
  assert.deepEqual(get('o'), { date: '2026-10-24', is_recurring: false });
  assert.deepEqual(get('n'), { date: '2026-10-24', is_recurring: false });
  assert.deepEqual((await lists.snapshot()).value.todos.items.map((i) => i.due), Array(5).fill('2026-10-24')); // what the frame shows
  await lists.patch('todos', 'z', { due: '2026-11-02' }); // past the clock change: still 8 PM in Chicago
  assert.equal(get('z').date, '2026-11-03T02:00:00.000Z');
  await lists.patch('todos', 'w', { due: null }); // None still takes the date, and the repeat, off
  assert.equal(get('w'), null);
});

test('lists: checking a repeating task reports that it is still open with its next date', async () => {
  const f = fakeTodoist();
  f.seed('r', 'Water plants', 'pt', { due: { date: '2026-10-21', is_recurring: true } });
  const realFetch = f.fetch;
  f.fetch = async (url, init) => { // closing a repeating task reschedules it instead of completing it
    if (init.method === 'POST' && /\/tasks\/r\/close$/.test(url)) { f.calls.push('POST /tasks/r/close'); f.tasks[0].due = { date: '2026-10-28', is_recurring: true }; return new Response(null, { status: 204 }); }
    return realFetch(url, init);
  };
  const { lists } = setup(f);
  const r = await lists.check('todos', 'r', true);
  assert.deepEqual(r, { id: 'r', checked: false, due: '2026-10-28' });
});

test('lists: if the read after a check fails, the answer follows the request, not the stale pre-check copy', async () => {
  const f = fakeTodoist();
  f.seed('a', 'Eggs', 'pg');
  const { lists } = setup(f);
  await lists.snapshot(); // cached: Eggs open
  const real = f.fetch;
  let closed = false;
  f.fetch = async (url, init) => {
    if (closed && init.method === 'GET') throw new Error('read failed');
    const res = await real(url, init);
    if (/\/close$/.test(url)) closed = true;
    return res;
  };
  assert.deepEqual(await lists.check('groceries', 'a', true), { id: 'a', checked: true, due: null });
});

test('lists: a repeated Todoist failure is logged once per list, not on every poll', async () => {
  resetProblemLog();
  const f = fakeTodoist();
  f.fail = true;
  const { lists } = setup(f);
  const log = mock.method(console, 'error', () => {});
  try { for (let i = 0; i < 3; i++) await lists.snapshot(); } finally { log.mock.restore(); }
  // once per list (the key is per list so two lists failing differently don't alternate), not once per poll
  assert.deepEqual(log.mock.calls.map((c) => c.arguments[0]).sort(), ['todoist groceries:', 'todoist todos:']);
});

test('lists: a UTC due datetime shows its Chicago date; plain dates and floating times are unchanged', async () => {
  const f = fakeTodoist();
  f.seed('a', 'A', 'pg', { due: { date: '2026-11-22T02:00:00Z' } }); // 8 pm on Nov 21 in Chicago
  f.seed('b', 'B', 'pg', { due: { date: '2026-11-22T02:00:00.000000+00:00' } });
  f.seed('c', 'C', 'pg', { due: { date: '2026-11-22T02:00:00' } });
  f.seed('d', 'D', 'pg', { due: { date: '2026-11-22' } });
  f.seed('e', 'E', 'pg', { due: { date: '2026-11-23T02:00:00+25:99' } }); // unparseable offset: falls back to the written date
  const { lists } = setup(f);
  const { value } = await lists.snapshot();
  assert.deepEqual(value.groceries.items.map((i) => i.due), ['2026-11-21', '2026-11-21', '2026-11-22', '2026-11-22', '2026-11-23']);
});

test('lists: a section created on a phone is found by sectionOk even after load() used its own refetch', async () => {
  const f = fakeTodoist();
  const { lists } = setup(f);
  await lists.snapshot(); // meta cached with no sections
  f.sections.push({ id: 'sNew', name: 'Target', project_id: 'pg', section_order: 1 });
  f.seed('9', 'Socks', 'pg', { section_id: 'sNew' });
  await lists.check('groceries', '9', true); // forces a reload: load() refetches the sections and spends its budget
  f.sections.push({ id: 'sNewer', name: 'Later', project_id: 'pg', section_order: 2 });
  assert.equal(await lists.sectionOk('groceries', 'sNewer'), true);
});

test('lists: a failed completed-today read still shows the open tasks', async () => {
  const f = fakeTodoist();
  f.seed('a', 'Eggs', 'pg');
  const real = f.fetch;
  f.fetch = async (url, init) => (/completed/.test(url) ? json(403, { error: 'Forbidden', http_code: 403 }) : real(url, init));
  const { lists } = setup(f);
  const { value } = await lists.snapshot();
  assert.deepEqual(value.groceries.items.map((i) => i.id), ['a']);
  assert.notEqual(lists.status(), 'down');
});

test('lists: an add whose answer is lost is found, not duplicated; a refused add (4xx) is not searched for', async () => {
  const f = fakeTodoist();
  const { lists } = setup(f);
  const realFetch = f.fetch;
  let lose = true;
  f.fetch = async (url, init) => {
    const res = await realFetch(url, init); // Todoist creates the task...
    if (lose && init.method === 'POST' && new URL(url).pathname.endsWith('/tasks')) throw new Error('connection dropped'); // ...but the answer never arrives
    return res;
  };
  const it = await lists.add('groceries', 'Oat milk');
  assert.equal(it.content, 'Oat milk');
  assert.equal(f.tasks.filter((t) => t.content === 'Oat milk').length, 1);
  lose = false;
  let refused = false, after = 0;
  f.fetch = async (url, init) => {
    if (refused) after++;
    if (init.method === 'POST' && new URL(url).pathname.endsWith('/tasks')) { refused = true; return json(400, { error: 'invalid' }); }
    return realFetch(url, init);
  };
  await assert.rejects(lists.add('groceries', 'Bad'), (e) => e.status === 502);
  assert.equal(after, 0, 'a refused add (4xx) must not be followed by a search');
});

test('lists: a lost add is never answered with a guess (no baseline, or several look-alikes, means failure)', async () => {
  const losing = (f) => { const real = f.fetch; f.fetch = async (url, init) => { const res = await real(url, init); if (init.method === 'POST' && new URL(url).pathname.endsWith('/tasks')) throw new Error('answer lost'); return res; }; };
  // 1. an identical task already exists and the list can't be read right before the add: do not hand back the OLD task's id
  let f = fakeTodoist();
  f.seed('old', 'Milk', 'pg');
  let { lists } = setup(f);
  const real1 = f.fetch;
  let reads = 0;
  f.fetch = async (url, init) => { if (init.method === 'GET' && new URL(url).pathname === '/api/v1/tasks' && reads++ < 1) throw new Error('read failed'); return real1(url, init); };
  losing(f);
  await assert.rejects(lists.add('groceries', 'Milk'), (e) => e.status === 502);
  // 2. two new identical tasks appear (the add was applied and someone else added the same thing): ambiguous, so report failure
  f = fakeTodoist();
  ({ lists } = setup(f));
  const real2 = f.fetch;
  f.fetch = async (url, init) => { const res = await real2(url, init); if (init.method === 'POST' && new URL(url).pathname.endsWith('/tasks')) { f.seed('other', 'Eggs', 'pg'); throw new Error('answer lost'); } return res; };
  await assert.rejects(lists.add('groceries', 'Eggs'), (e) => e.status === 502);
  assert.equal(f.tasks.filter((t) => t.content === 'Eggs').length, 2);
});

test('lists: a lost add is not answered with a phone\'s task when the baseline read fails (the stale cache is no baseline)', async () => {
  const f = fakeTodoist();
  const { lists } = setup(f);
  await lists.snapshot(); // warm cache: no Milk yet
  f.seed('phone1', 'Milk', 'pg'); // a phone adds Milk
  const real = f.fetch;
  let reads = 0;
  f.fetch = async (url, init) => {
    const p = new URL(url).pathname;
    if (init.method === 'GET' && p === '/api/v1/tasks' && reads++ < 1) throw new Error('read failed'); // the baseline read
    if (init.method === 'POST' && p === '/api/v1/tasks') throw new Error('answer lost'); // our add never got through
    return real(url, init);
  };
  await assert.rejects(lists.add('groceries', 'Milk'), (e) => e.status === 502);
});

test('lists: an add finishes or fails inside its deadline, and the baseline read never waits out a 429', async () => {
  const hang = (u, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason))); // Todoist never answers
  const td = createTodoist({ token: TOKEN, fetchFn: hang });
  const lists = createTodoistLists(td, { groceries: 'pg', todos: 'pt' }, NOW, { addMs: 300, baselineMs: 100, recoverMs: 100 });
  const t0 = Date.now();
  await assert.rejects(lists.add('groceries', 'Milk'), (e) => e.status === 502);
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
  const f = fakeTodoist();
  f.rate429 = 1;
  f.retryAfter = 2;
  const lists2 = createTodoistLists(createTodoist({ token: TOKEN, fetchFn: (u, i) => f.fetch(u, i) }), { groceries: 'pg', todos: 'pt' }, NOW);
  const t1 = Date.now();
  await lists2.add('groceries', 'Milk');
  assert.ok(Date.now() - t1 < 1500, 'a 429 on the baseline read is not retried');
  assert.deepEqual(f.calls.map((c) => c.split('?')[0]), ['GET /tasks', 'POST /tasks']);
});

test('lists: a POST cut off at its deadline is still found (the recovery read has its own time); a 429 on the POST is not retried', async () => {
  const f = fakeTodoist();
  const real = f.fetch;
  f.fetch = async (url, init) => {
    const res = await real(url, init);
    if (init.method === 'POST' && new URL(url).pathname === '/api/v1/tasks') await new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason))); // created, then the answer hangs
    return res;
  };
  const lists = createTodoistLists(createTodoist({ token: TOKEN, fetchFn: (u, i) => f.fetch(u, i) }), { groceries: 'pg', todos: 'pt' }, NOW, { addMs: 600, baselineMs: 200, recoverMs: 200 });
  const it = await lists.add('groceries', 'Milk');
  assert.equal(it.content, 'Milk');
  assert.equal(f.tasks.filter((t) => t.content === 'Milk').length, 1);
  let posts = 0;
  f.fetch = async (url, init) => { // a 429 on the POST means nothing was created: fail at once, no second POST
    if (init.method === 'POST' && posts++ === 0) { f.calls.push('POST /tasks'); return json(429, { error: 'Rate limit exceeded', error_extra: { retry_after: 0.01 } }); }
    return real(url, init);
  };
  await assert.rejects(lists.add('groceries', 'Eggs'), (e) => e.status === 503); // nothing created: the page may offer Try again
  assert.equal(f.calls.filter((c) => c === 'POST /tasks').length, 2, 'one POST for Milk, one for Eggs');
  assert.equal(f.tasks.filter((t) => t.content === 'Eggs').length, 0);
});

test('lists: a slow sections refresh cannot eat the add\'s time (the section check has its own short budget)', async () => {
  const f = fakeTodoist();
  const real = f.fetch;
  f.fetch = async (url, init) => (/\/sections/.test(url) ? new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason))) : real(url, init));
  const lists = createTodoistLists(createTodoist({ token: TOKEN, fetchFn: (u, i) => f.fetch(u, i) }), { groceries: 'pg', todos: 'pt' }, NOW, { sectionMs: 100 });
  const t0 = Date.now();
  await assert.rejects(lists.sectionOk('groceries', 'sA'), (e) => e.status === 503); // nothing was sent: the page may offer Try again
  assert.ok(Date.now() - t0 < 1000, `took ${Date.now() - t0} ms`);
});

test('lists: a multi-step edit that fails halfway still refreshes from Todoist (no stale cache)', async () => {
  const f = fakeTodoist();
  f.sections.push({ id: 'sA', name: 'Hy-Vee', project_id: 'pg', section_order: 1 });
  f.seed('t', 'Milk', 'pg');
  const { lists } = setup(f);
  await lists.snapshot();
  const real = f.fetch;
  f.fetch = async (url, init) => (new URL(url).pathname.endsWith('/move') ? new Response(JSON.stringify({ error: 'nope' }), { status: 500 }) : real(url, init));
  await assert.rejects(lists.patch('groceries', 't', { content: 'Oat milk', sectionId: 'sA' }), (e) => e.status === 502);
  assert.equal(f.tasks[0].content, 'Oat milk'); // the first half did happen
  f.fetch = real;
  const items = (await lists.snapshot()).value.groceries.items;
  assert.equal(items[0].content, 'Oat milk'); // and the page sees it, not a 55-second-old copy
});

test('lists: an empty edit makes no Todoist calls; sections that never loaded refuse section writes instead of calling them unknown', async () => {
  const f = fakeTodoist();
  f.seed('t', 'Milk', 'pg');
  const { lists } = setup(f);
  await lists.snapshot();
  const before = f.calls.length;
  assert.deepEqual(await lists.patch('groceries', 't', {}), { id: 't' });
  assert.equal(f.calls.length, before);
  const g = fakeTodoist();
  const real = g.fetch;
  g.fetch = async (url, init) => (/\/(projects|sections)/.test(new URL(url).pathname) ? new Response('{}', { status: 500 }) : real(url, init));
  const { lists: l2 } = setup(g);
  await assert.rejects(l2.sectionOk('groceries', 'sA'), (e) => e.status === 503);
  assert.equal(await l2.sectionOk('groceries', null), true);
  const snap = (await l2.snapshot()).value.groceries; // the page still gets its items, as one plain list
  assert.equal(snap.sections.length, 0);
});

test('lists: a task in an archived or unknown section does not trigger a sections refetch on every load', async () => {
  const f = fakeTodoist();
  f.seed('t', 'Old store item', 'pg', { section_id: 'gone' });
  const { lists } = setup(f);
  await lists.snapshot();
  const sectionCalls = () => f.calls.filter((c) => c.includes('/sections')).length;
  const first = sectionCalls();
  for (let i = 0; i < 5; i++) { await lists.check('groceries', 't', false).catch(() => {}); await lists.snapshot(); }
  assert.ok(sectionCalls() - first <= 2, `sections were fetched ${sectionCalls() - first} extra times`);
});

test('lists: an item checked off in a store keeps that store, also after it is reopened', async () => {
  const f = fakeTodoist();
  f.sections.push({ id: 'sA', name: 'Hy-Vee', project_id: 'pg', section_order: 1 });
  f.seed('t', 'Milk', 'pg', { section_id: 'sA' });
  const { lists } = setup(f);
  await lists.check('groceries', 't', true);
  let it = (await lists.snapshot()).value.groceries.items.find((i) => i.id === 't');
  assert.deepEqual([it.checked, it.sectionId], [true, 'sA']);
  await lists.check('groceries', 't', false);
  it = (await lists.snapshot()).value.groceries.items.find((i) => i.id === 't');
  assert.deepEqual([it.checked, it.sectionId], [false, 'sA']);
});

test('lists: rename and due date; clearing a due date tries "no date" then null, and fails loudly if neither works', async () => {
  const f = fakeTodoist();
  f.seed('t1', 'Call plumber', 'pt', { due: { date: '2026-10-22' } });
  const { lists } = setup(f);
  await lists.patch('todos', 't1', { content: 'Call the plumber', due: '2026-10-25' });
  assert.equal(f.tasks[0].content, 'Call the plumber');
  assert.equal(f.tasks[0].due.date, '2026-10-25');
  await lists.patch('todos', 't1', { due: null });
  assert.equal(f.tasks[0].due, null);
  f.tasks[0].due = { date: '2026-10-26' };
  f.clearByString = false; // pretend "no date" is not honored: the explicit-null fallback must kick in
  await lists.patch('todos', 't1', { due: null });
  assert.equal(f.tasks[0].due, null);
  f.tasks[0].due = { date: '2026-10-26' };
  f.clearByNull = false;
  await assert.rejects(lists.patch('todos', 't1', { due: null }), (e) => e.status === 502);
});

test('lists: clearing a due date is verified by reading the task back; an empty (204) answer is not taken as success', async () => {
  const f = fakeTodoist();
  f.seed('t1', 'Call plumber', 'pt', { due: { date: '2026-10-22' } });
  const { lists } = setup(f);
  const realFetch = f.fetch;
  f.fetch = async (url, init) => { // Todoist answers 204 to the update but changes nothing
    if (init.method === 'POST' && new URL(url).pathname === '/api/v1/tasks/t1') { f.calls.push('POST /tasks/t1'); return new Response(null, { status: 204 }); }
    return realFetch(url, init);
  };
  await assert.rejects(lists.patch('todos', 't1', { due: null }), (e) => e.status === 502);
  assert.deepEqual(f.tasks[0].due, { date: '2026-10-22' }); // and we did not pretend otherwise
});

test('lists: upstream down -> last good copy with stale; never reached -> empty with stale; errors never leak the token or URL', async () => {
  const f = fakeTodoist();
  f.seed('a', 'Eggs', 'pg');
  const { lists } = setup(f);
  await lists.snapshot();
  f.fail = true;
  const { lists: fresh } = setup(f);
  const empty = await fresh.snapshot();
  assert.equal(empty.stale, true);
  assert.deepEqual(empty.value.groceries.items, []);
  assert.equal(fresh.status(), 'down');
  await assert.rejects(fresh.add('groceries', 'x'), (e) => e.status === 502 && !e.message.includes(TOKEN) && !e.message.includes('secret.example'));
});

test('lists: stale copy served after a later outage', async () => {
  const f = fakeTodoist();
  f.seed('a', 'Eggs', 'pg');
  const { lists } = setup(f);
  await lists.snapshot();
  await lists.add('groceries', 'Milk'); // resets the cache, so the next read hits the network
  f.fail = true;
  const r = await lists.snapshot();
  assert.equal(r.stale, true);
  assert.deepEqual(r.value.groceries.items.map((i) => i.content), ['Eggs']); // last good copy
  assert.equal(lists.status(), 'stale');
});

test('config: Todoist is all or nothing', () => {
  assert.equal(parseTodoist({}), null);
  assert.deepEqual(parseTodoist({ TODOIST_TOKEN: 'tok', TODOIST_GROCERIES_ID: '2203306141', TODOIST_TODOS_ID: '6Jf8VQXxpwv56VQ7' }), { token: 'tok', lists: { groceries: '2203306141', todos: '6Jf8VQXxpwv56VQ7' } });
  assert.throws(() => parseTodoist({ TODOIST_TOKEN: 'tok', TODOIST_GROCERIES_ID: '1' }), /together/);
  assert.throws(() => parseTodoist({ TODOIST_TOKEN: 'tok', TODOIST_GROCERIES_ID: 'a b', TODOIST_TODOS_ID: '2' }), /look wrong/);
});

test('lists: one list failing still dates the snapshot by the lists that loaded (the frame keeps only a never-loaded section)', async () => {
  resetProblemLog();
  const f = fakeTodoist();
  const { lists } = setup(f);
  const real = f.fetch;
  f.fetch = (u, i) => (String(u).includes('pg') ? Promise.resolve(new Response('{}', { status: 500 })) : real(u, i));
  const log = mock.method(console, 'error', () => {});
  let r;
  try { r = await lists.snapshot(); } finally { log.mock.restore(); }
  assert.equal(r.stale, true);
  assert.ok(r.at > 0, 'at: ' + r.at);
  assert.deepEqual(r.value.groceries.items, []);
});

test('adapter: a create is never retried on 429, even without a deadline (a retry could add a duplicate); other writes are', async () => {
  const f = fakeTodoist();
  const { td } = setup(f);
  f.rate429 = 1;
  await assert.rejects(td.add('Eggs', 'pg'), (e) => e.status === 429);
  assert.equal(f.tasks.filter((t) => t.content === 'Eggs').length, 0);
  const t = await td.add('Eggs', 'pg');
  f.rate429 = 1;
  await td.close(t.id); // waited out once
  assert.equal(f.tasks.some((x) => x.id === t.id), false);
});

test('lists: a refused token (401/403) is reported as signed out; an outage or a good read is not', async () => {
  const quiet = mock.method(console, 'error', () => {});
  try {
    const ok = setup(fakeTodoist()).lists; await ok.snapshot(); assert.equal(ok.signedOut(), false);
    const down = fakeTodoist(); down.fail = true; const d = setup(down).lists; await d.snapshot(); assert.equal(d.signedOut(), false);
    for (const code of [401, 403]) {
      const f = fakeTodoist(); f.fetch = async () => new Response(JSON.stringify({ error: 'unauthorized' }), { status: code });
      const l = setup(f).lists; await l.snapshot(); assert.equal(l.signedOut(), true, String(code));
    }
  } finally { quiet.mock.restore(); }
});

test('lists: one refused list keeps the signed-out note up while the other list reads fine', async () => {
  const quiet = mock.method(console, 'error', () => {});
  try {
    const f = fakeTodoist(), real = f.fetch;
    f.fetch = async (u, i) => (String(u).includes('project_id=pg') && String(u).includes('/tasks?') ? new Response('{"error":"forbidden"}', { status: 403 }) : real(u, i));
    const l = setup(f).lists; await l.snapshot(); assert.equal(l.signedOut(), true);
  } finally { quiet.mock.restore(); }
});
