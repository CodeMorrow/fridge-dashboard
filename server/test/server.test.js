import { test, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { writeFileSync, rmSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { server, resetLists, resetEvents, resetWriteBudget, logoType, lastGood, headsUpFor, capped } from '../src/index.js';
import { resetProblemLog } from '../src/log.js';

let base;
before(() => new Promise((r) => server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); })));
after(() => server.close());
beforeEach(() => { resetLists(); resetEvents(); resetWriteBudget(); });

test('health', async () => assert.equal((await (await fetch(`${base}/api/health`)).json()).ok, true));

test('state matches the contract shape', async () => {
  const s = await (await fetch(`${base}/api/state`)).json();
  assert.equal(s.weather.daily.length, 10);
  for (const k of ['now', 'calendar', 'lists', 'dinner', 'countdowns', 'headsUp', 'stale', 'updatedAt']) assert.ok(k in s, k);
  assert.ok('groceries' in s.lists && 'todos' in s.lists);
});

test('display profile found and unknown 404s', async () => {
  const fridge = await (await fetch(`${base}/api/display/fridge`)).json();
  assert.equal(fridge.accent.light, '#1D5FD6');
  assert.deepEqual(fridge.teams, [{ id: 'husker', priority: 1 }, { id: 'packer', priority: 2 }, { id: 'creighton', priority: 4 }]); // husker once, at its best // the page picks the winner of a two-game day
  assert.equal((await fetch(`${base}/api/display/nope`)).status, 404);
  for (const k of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) assert.equal((await fetch(`${base}/api/display/${k}`)).status, 404, k); // inherited keys are not displays
});

test('static path traversal is refused', async () => {
  const res = await fetch(`${base}/..%2F..%2Fpackage.json`);
  assert.equal(res.status, 404); // the handler always answers 404 here; accepting 403 as well would hide a change
});

test('calendar range filters events and rejects bad ranges', async () => {
  const r = await (await fetch(`${base}/api/calendar?from=2026-10-31&to=2026-10-31`)).json();
  assert.deepEqual(r.events.map((e) => e.id), ['e90', 'e91', 'e92']); // Halloween party and the two sample games
  assert.equal((await fetch(`${base}/api/calendar?from=2026-10-01`)).status, 400);
  assert.equal((await fetch(`${base}/api/calendar?from=2026-01-01&to=2026-12-31`)).status, 400);
  assert.equal((await fetch(`${base}/api/calendar?from=9999-12-31&to=9999-12-31`)).status, 400);
});

const H = { 'x-dashboard': '1', 'content-type': 'application/json' };
const call = (method, path, body) => fetch(`${base}${path}`, { method, headers: body === undefined ? { 'x-dashboard': '1' } : H, body: body === undefined ? undefined : JSON.stringify(body) });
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
  assert.equal((await fetch(`${base}/api/lists/groceries/items`, { method: 'POST', headers: H, body: '{bad' })).status, 400);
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

// ---- request safety (no-auth LAN API) ----
const raw = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const u = new URL(base);
  const r = http.request({ host: u.hostname, port: u.port, path, method, headers }, (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode, body: d })); });
  r.on('error', reject);
  r.end(body);
});

test('safety: writes without the x-dashboard header are refused (cross-site forgery); reads are not affected', async () => {
  const forged = await fetch(`${base}/api/lists/groceries/items`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{"content":"pwned"}' });
  assert.equal(forged.status, 403);
  assert.equal((await fetch(`${base}/api/lists/groceries/items/g1/check`, { method: 'POST' })).status, 403); // simple no-body POST
  assert.equal((await items('groceries')).some((i) => i.content === 'pwned'), false);
  assert.equal((await fetch(`${base}/api/health`)).status, 200);
});

test('safety: a JSON body is required, and it must be an object', async () => {
  const plain = await fetch(`${base}/api/lists/groceries/items`, { method: 'POST', headers: { 'x-dashboard': '1', 'content-type': 'text/plain' }, body: '{"content":"x"}' });
  assert.equal(plain.status, 415);
  for (const bad of ['null', '[1]', '"str"', '7']) {
    assert.equal((await fetch(`${base}/api/lists/groceries/items`, { method: 'POST', headers: H, body: bad })).status, 400, bad);
    assert.equal((await fetch(`${base}/api/lists/groceries/items/g1`, { method: 'PATCH', headers: H, body: bad })).status, 400, bad);
  }
});

test('safety: requests addressed to an unknown host name are refused (DNS rebinding); IPs and localhost are fine', async () => {
  assert.equal((await raw('/api/state', { headers: { host: 'evil.example.com' } })).status, 403);
  assert.equal((await raw('/api/state', { headers: { host: 'evil.example.com:8080' } })).status, 403);
  assert.equal((await raw('/api/state', { headers: { host: '192.168.2.20:8080' } })).status, 200);
  assert.equal((await raw('/api/state', { headers: { host: 'localhost:8080' } })).status, 200);
  assert.equal((await raw('/api/state', { headers: { host: '[::1]:8080' } })).status, 200);
});

test('validation: malformed URL escapes and impossible dates are 400, not 500', async () => {
  assert.equal((await raw('/%E0%A4%A')).status, 400);
  assert.equal((await fetch(`${base}/api/calendar?from=2026-02-31&to=2026-03-02`)).status, 400);
  assert.equal((await fetch(`${base}/api/calendar?from=2026-10-01&to=2026-11-11`)).status, 200); // 42 days inclusive
  assert.equal((await fetch(`${base}/api/calendar?from=2026-10-01&to=2026-11-12`)).status, 400); // 43 days
});

test('state says when each source was really fetched', async () => {
  const s = await (await fetch(`${base}/api/state`)).json();
  for (const k of ['weather', 'calendar', 'lists']) assert.match(s.asOf[k], /^\d{4}-\d{2}-\d{2}T/);
});

test('team logos: type from the file bytes, a missing or odd name is a 404', async () => {
  const dir = fileURLToPath(new URL('../team-logos/', import.meta.url)), f = dir + 'zz-test-logo.png';
  mkdirSync(dir, { recursive: true });
  writeFileSync(f, Buffer.from('RIFF0000WEBPVP8 ', 'latin1')); // WebP saved under a .png name
  try {
    const ok = await fetch(`${base}/team-logos/zz-test-logo.png`);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('content-type'), 'image/webp');
    assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
  } finally { rmSync(f, { force: true }); }
  const gone = await fetch(`${base}/team-logos/zz-test-logo.png`);
  assert.deepEqual([gone.status, gone.headers.get('cache-control')], [404, 'max-age=3600']);
  assert.equal((await fetch(`${base}/team-logos/..%2Fdisplays.png`)).status, 404);
});

test('logoType recognises WebP, PNG, JPEG and SVG (with BOM or blank lines) and nothing else', () => {
  const t = (x) => logoType(Buffer.from(x, 'latin1'));
  assert.equal(t('RIFF0000WEBPVP8 '), 'image/webp');
  assert.equal(t('\x89PNG\r\n\x1a\n'), 'image/png');
  assert.equal(t('\xff\xd8\xff\xe0'), 'image/jpeg');
  assert.equal(t('\xef\xbb\xbf\n  <svg xmlns="x"/>'), 'image/svg+xml');
  assert.equal(t('<?xml version="1.0"?><svg/>'), 'image/svg+xml');
  assert.equal(t('<html>'), 'application/octet-stream');
  assert.equal(t('RIFF0000WAVEfmt '), 'application/octet-stream');
});

test('a displays.json that stops validating keeps serving the last good copy', async () => {
  const C = { light: '#123456', dark: '#ABCDEF' };
  const good = { fridge: { accent: C, gameDay: { husker: C }, teams: [{ id: 'husker', calendar: 'Huskers', priority: 1 }] } };
  const bad = { fridge: { accent: C, gameDay: {}, teams: [{ id: 'nope', calendar: 'x', priority: 1 }] } };
  let file = good, logs = [];
  const read = lastGood(async () => { if (file === 'junk') throw new SyntaxError('bad json'); return file; }, (m) => logs.push(m));
  assert.equal(await read(), good);
  file = bad; assert.equal(await read(), good); assert.equal(await read(), good);
  file = 'junk'; assert.equal(await read(), good);
  file = { fridge: { gameDay: { husker: C }, teams: good.fridge.teams } }; assert.equal(await read(), good); // no accent: the frame's theme would throw on boot
  file = { fridge: { accent: C, gameDay: { husker: { light: 'red', dark: '#000000' } } } }; assert.equal(await read(), good); // the theme mixes #rrggbb only
  file = { fridge: { accent: { light: ['#123456'], dark: '#000000' } } }; assert.equal(await read(), good); // a list is not a color, though it reads as one
  assert.equal(logs.length, 5); // each new problem once, not on every poll
  const next = { fridge: { accent: C, gameDay: {} } };
  file = next; assert.equal(await read(), next); // a fixed file is picked up again
  await assert.rejects(lastGood(async () => bad, () => {})(), /^Error: cannot start: displays\.json: /); // nothing good yet: fail loudly, naming the file
  await assert.rejects(lastGood(async () => { throw new SyntaxError('secret text'); }, () => {})(), { message: 'cannot start: displays.json: not valid JSON' });
  // one calendar linked to two teams across displays is refused on reload, like at start; a bad file's text is never logged
  const t = (id) => ({ accent: C, gameDay: {}, teams: [{ id, calendar: 'same@x', priority: 1 }] });
  const two = { a: t('lions'), b: t('bears') };
  const log2 = []; file = 'junk';
  const read2 = lastGood(async () => (file === 'junk' ? JSON.parse('{"secret": oops}') : file), (m) => log2.push(m));
  file = next; await read2(); file = 'junk'; await read2();
  const log3 = []; file = next;
  const read3 = lastGood(async () => file, (m) => log3.push(m));
  await read3(); file = two; assert.equal(await read3(), next); assert.equal(log3.length, 1);
  assert.ok(log2.every((m) => !m.includes('secret')), log2.join());
});

test('an event time on a day that does not exist is refused, not moved to the next month', async () => {
  const add = { calendar: 'Family', title: 'Nope', allDay: false, start: '2026-02-31T10:00:00Z', end: '2026-02-31T11:00:00Z' };
  assert.equal((await call('POST', '/api/events', add)).status, 400);
  assert.equal((await call('POST', '/api/events', { ...add, start: '2026-02-28T10:00:00-06:00', end: '2026-02-28T11:00:00-06:00' })).status, 201);
});

test('trash heads-up shows the day before a Trash calendar pickup, holiday shifts included', () => {
  const on = (title, extra) => ({ calendarName: 'Trash', start: '2026-12-31', title, ...extra }); // a Thursday pickup
  const trash = [{ label: 'Trash tonight', banner: 'Put the trash out tonight' }];
  assert.deepEqual(headsUpFor('2026-12-30', [on('Garbage')]), trash);
  assert.deepEqual(headsUpFor('2026-12-29', [on('Garbage'), on('Garbage', { calendarName: 'Family', start: '2026-12-30' })]), []); // the usual Tuesday
  assert.deepEqual(headsUpFor('2026-12-31', [on('Garbage')]), []);
  for (const e of [{ calendarName: 'trash' }, { calendarName: 'Family', calendars: ['Family', 'Trash'] }]) { // any case; folded with a person's copy
    assert.deepEqual(headsUpFor('2026-12-30', [on('Garbage', e)]), trash);
  }
});

test('trash heads-up names what goes out, and ignores the feed\'s other days', () => {
  const said = (title) => headsUpFor('2026-12-30', [{ calendarName: 'Trash', start: '2026-12-31', title }]).map((x) => [x.label, x.banner]);
  assert.deepEqual(said('Garbage and recycling'), [['Trash + recycling tonight', 'Trash + recycling out tonight']]);
  assert.deepEqual(said('Garbage and yardwaste'), [['Trash + yard waste tonight', 'Trash + yard waste out tonight']]);
  assert.deepEqual(said('Garbage, recycling, and yardwaste'), [['Trash, recycling + yard waste tonight', 'Trash, recycling + yard waste tonight']]);
  assert.deepEqual(said('Cleanup'), []);
  assert.deepEqual(said('Tires collection'), []);
});

test('a shared event (one copy per person, shown once): edits and deletes reach every copy; a move to one person keeps only theirs', async () => {
  const day = async () => (await (await fetch(`${base}/api/calendar?from=2026-10-22&to=2026-10-22`)).json()).events;
  const add = { title: 'Recital', allDay: false, start: '2026-10-22T22:00:00.000Z', end: '2026-10-22T23:00:00.000Z' };
  const both = async () => {
    for (const calendar of ['Family', 'Mary']) assert.equal((await call('POST', '/api/events', { ...add, calendar })).status, 201);
    const ev = (await day()).filter((e) => e.title === add.title);
    assert.equal(ev.length, 1);
    assert.deepEqual(ev[0].calendars, ['Family', 'Mary']);
    assert.deepEqual(ev[0].also.map((r) => r.calendar), ['Mary']);
    return { calendar: ev[0].calendarName, uid: ev[0].uid, rid: null, also: ev[0].also };
  };
  const copies = async (title) => (await day()).filter((e) => e.title === title).map((e) => e.calendars || [e.calendarName]);

  let ref = await both();
  assert.equal((await call('PATCH', '/api/events', { ...ref, ...add, title: 'Recital 2', to: 'Family' })).status, 200);
  assert.deepEqual(await copies('Recital 2'), [['Family', 'Mary']]); // both copies changed, so they still fold
  ref = { ...ref, also: (await day()).find((e) => e.title === 'Recital 2').also };
  assert.equal((await call('PATCH', '/api/events', { ...ref, ...add, title: 'Recital 3', to: 'Mary' })).status, 200);
  assert.deepEqual(await copies('Recital 3'), [['Mary']]); // Mary's own copy kept, Family's deleted
  assert.equal((await call('DELETE', '/api/events', { calendar: 'Mary', uid: (await day()).find((e) => e.title === 'Recital 3').uid })).status, 200);

  ref = await both();
  assert.equal((await call('PATCH', '/api/events', { ...ref, ...add, title: 'Recital 4', to: 'John' })).status, 200);
  assert.deepEqual(await copies('Recital 4'), [['John']]); // nobody's copy on John's: the first moves there, the rest go
  assert.equal((await call('DELETE', '/api/events', { calendar: 'John', uid: (await day()).find((e) => e.title === 'Recital 4').uid })).status, 200);

  ref = await both();
  assert.equal((await call('DELETE', '/api/events', { ...ref, also: [...ref.also, { calendar: 'Huskers', uid: 'x' }] })).status, 200); // a team copy is skipped
  assert.deepEqual(await copies('Recital'), []);
  ref = await both();
  assert.equal((await call('PATCH', '/api/events', { ...ref, ...add, to: 'Mary', scope: 'one' })).status, 400, 'one instance never moves');
  assert.equal((await call('DELETE', '/api/events', { ...ref, also: [...ref.also, ...ref.also] })).status, 200, 'a duplicate copy is sent once');
  assert.deepEqual(await copies('Recital'), []);
  for (const [also, why] of [['Mary', 'not a list'], [[{ calendar: 'Mary', uid: '' }], 'bad uid'], [[{ calendar: 'Mary', uid: 'u', rid: 'x' }], 'bad rid'], [Array(11).fill({ calendar: 'Mary', uid: 'u' }), 'too many']]) {
    assert.equal((await call('DELETE', '/api/events', { calendar: 'Family', uid: 'u', also })).status, 400, why);
  }
});

test('dinner: set, shown in state with recent names, cleared; bad input refused', async () => {
  const state = async () => (await (await fetch(`${base}/api/state`)).json()).dinner;
  assert.deepEqual(await state(), { tonight: null, week: {}, recent: [] });
  assert.deepEqual(await (await call('PUT', '/api/dinner/2026-10-21', { name: '  Tacos ' })).json(), { date: '2026-10-21', name: 'Tacos' });
  await call('PUT', '/api/dinner/2026-10-22', { name: 'Pizza' });
  await call('PUT', '/api/dinner/2026-10-23', { name: 'Tacos' });
  const d = await state();
  assert.equal(d.tonight, 'Tacos'); // sample "today" is 2026-10-21
  assert.deepEqual(d.week, { '2026-10-21': 'Tacos', '2026-10-22': 'Pizza', '2026-10-23': 'Tacos' });
  assert.deepEqual(d.recent, ['Tacos', 'Pizza']); // newest first, no repeats
  assert.equal((await call('PUT', '/api/dinner/2026-02-31', { name: 'x' })).status, 400); // not a real date
  assert.equal((await call('PUT', '/api/dinner/2026-10-21', { name: 'x'.repeat(81) })).status, 400);
  assert.equal((await call('PUT', '/api/dinner/2026-10-21', { name: 5 })).status, 400);
  assert.equal((await call('GET', '/api/dinner/2026-10-21')).status, 405);
  assert.equal((await fetch(`${base}/api/dinner/2026-10-21`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{"name":"x"}' })).status, 403); // no x-dashboard header
  for (const k of ['2026-10-21', '2026-10-22', '2026-10-23']) await call('PUT', `/api/dinner/${k}`, { name: '' }); // empty clears
  assert.deepEqual(await state(), { tonight: null, week: {}, recent: [] });
});

test('dinner: only the last ~400 days and the future are sent; the file keeps older ones', async () => {
  for (const k of ['2025-09-01', '2025-09-15', '2025-09-16', '2025-09-30', '2026-10-21', '2027-01-01']) await call('PUT', `/api/dinner/${k}`, { name: 'Soup' }); // sample today is 2026-10-21; 400 days back is 2025-09-16
  const d = (await (await fetch(`${base}/api/state`)).json()).dinner;
  assert.deepEqual(Object.keys(d.week).sort(), ['2025-09-16', '2025-09-30', '2026-10-21', '2027-01-01']); // the cutoff day itself is kept
  assert.ok(Object.hasOwn(JSON.parse(readFileSync(process.env.DINNERS_FILE || join(tmpdir(), 'fridge-dinners-' + process.pid + '.json'), 'utf8')), '2025-09-01'));
  for (const k of ['2025-09-01', '2025-09-15', '2025-09-16', '2025-09-30', '2026-10-21', '2027-01-01']) await call('PUT', `/api/dinner/${k}`, { name: '' });
});

test('calendar edits on the sample week: add, edit and move, delete; team games and bad input refused', async () => {
  const day = async () => (await (await fetch(`${base}/api/calendar?from=2026-10-22&to=2026-10-22`)).json()).events;
  const add = { calendar: 'family', title: ' Haircut ', allDay: false, start: '2026-10-22T19:00:00.000Z', end: '2026-10-22T19:30:00.000Z' };
  assert.equal((await call('POST', '/api/events', add)).status, 201);
  const ev = (await day()).find((e) => e.title === 'Haircut');
  assert.equal(ev.calendarName, 'Family');
  const ref = { calendar: 'Family', uid: ev.uid };
  assert.equal((await call('PATCH', '/api/events', { ...ref, ...add, to: 'Mary', title: 'Haircut (Mary)' })).status, 200);
  assert.deepEqual((await day()).filter((e) => e.uid === ev.uid).map((e) => [e.title, e.calendarName]), [['Haircut (Mary)', 'Mary']]);
  assert.equal((await call('DELETE', '/api/events', { ...ref, calendar: 'Mary' })).status, 200);
  assert.equal((await day()).some((e) => e.uid === ev.uid), false);
  assert.equal((await call('DELETE', '/api/events', { ...ref, calendar: 'Mary' })).status, 404);
  for (const [bad, why] of [[{ calendar: 'Huskers' }, 'team schedule'], [{ title: '' }, 'no title'], [{ title: undefined }, 'title left out'], [{ allDay: 'yes' }, 'allDay'], [{ end: add.start }, 'zero length'],
    [{ allDay: true, start: '2026-10-22', end: '2026-10-22' }, 'all-day end is exclusive'], [{ start: 'soon' }, 'not a time'], [{ start: '2026-10-22T14:00', end: '2026-10-22T15:00' }, 'a time without a zone'], [{ scope: 'some' }, 'scope']]) {
    assert.equal((await call('POST', '/api/events', { ...add, ...bad })).status, 400, why);
  }
  assert.equal((await call('PATCH', '/api/events', { ...add, uid: '' })).status, 400, 'edit names the event');
  assert.equal((await call('PATCH', '/api/events', { ...add, uid: 'e01', rid: 'x' })).status, 400, 'bad rid');
  assert.equal((await call('GET', '/api/events')).status, 405);
  assert.equal((await fetch(`${base}/api/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(add) })).status, 403, 'x-dashboard header required');
});

test('a source too slow for /api/state is sent empty and stale, until its first answer only', async () => {
  const slow = (v, ms) => new Promise((r) => setTimeout(r, ms, v));
  assert.deepEqual(await capped('t1', new Promise(() => {}), [], 20), { value: [], stale: true, at: null, down: true });
  await capped('t1', Promise.resolve({ value: [], stale: true, at: null }), [], 20); // an upstream that failed has not answered
  assert.deepEqual(await capped('t1', new Promise(() => {}), [], 20), { value: [], stale: true, at: null, down: true });
  assert.deepEqual(await capped('t1', Promise.resolve({ value: [1], stale: false, at: 5 }), [], 20), { value: [1], stale: false, at: 5 });
  // e.g. a write reset the cache and the refetch is slow: wait for it, never an older or empty copy
  assert.deepEqual(await capped('t1', slow({ value: [2], stale: false, at: 6 }, 60), [], 20), { value: [2], stale: false, at: 6 });
});

test('clientlog: at most 5 a minute per device, apart from its list and calendar budget', async () => {
  resetWriteBudget(); resetProblemLog();
  const log = mock.method(console, 'error', () => {});
  try {
    const codes = [];
    for (let i = 0; i < 65; i++) codes.push((await call('POST', '/api/clientlog', { msg: 'boom ' + (i % 2) })).status); // alternating: dedupe alone would log each
    assert.deepEqual(codes, [...Array(5).fill(200), ...Array(60).fill(429)]);
    assert.equal(log.mock.calls.length, 5);
    assert.equal((await call('PUT', '/api/dinner/2026-10-21', { name: '' })).status, 200); // 65 reports (more than the 60 a minute) leave the saves untouched
  } finally { log.mock.restore(); resetWriteBudget(); }
});

test('clientlog: a page error lands in the server log once, cleaned, and needs the write header', async () => {
  resetProblemLog();
  const log = mock.method(console, 'error', () => {});
  try {
    const body = { msg: 'render failed: x is undefined\n\x1b[31mred', src: 'index-abc.js', line: '1:2345', view: 'home' };
    assert.equal((await call('POST', '/api/clientlog', body)).status, 200);
    assert.equal((await call('POST', '/api/clientlog', body)).status, 200); // the same message again within the hour: not logged twice
    assert.deepEqual(log.mock.calls.map((c) => c.arguments.join(' ')), ['page: [home index-abc.js:1:2345] render failed: x is undefined [31mred']);
    assert.equal((await fetch(`${base}/api/clientlog`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 403);
    assert.equal((await call('POST', '/api/clientlog', { msg: 'y'.repeat(5000) })).status, 200);
    assert.ok(log.mock.calls.at(-1).arguments.join(' ').length <= 'page: '.length + 160, 'cut short');
  } finally { log.mock.restore(); }
});
