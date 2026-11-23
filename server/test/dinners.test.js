import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDinners, recentDinners } from '../src/dinners.js';

const dir = mkdtempSync(join(tmpdir(), 'fd-dinners-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));

test('set, persist across restarts, clear', async () => {
  const f = join(dir, 'a', 'dinners.json'); // the folder does not exist yet
  const a = createDinners(f);
  assert.deepEqual(await a.all(), {});
  await a.set('2026-11-24', 'Tacos');
  await a.set('2026-11-25', 'Pizza');
  assert.deepEqual(JSON.parse(readFileSync(f, 'utf8')), { '2026-11-24': 'Tacos', '2026-11-25': 'Pizza' });
  assert.deepEqual(await createDinners(f).all(), { '2026-11-24': 'Tacos', '2026-11-25': 'Pizza' }); // a fresh instance reads the file
  await a.set('2026-11-24', null);
  assert.deepEqual(await createDinners(f).all(), { '2026-11-25': 'Pizza' });
  assert.equal(existsSync(f + '.tmp'), false);
});

test('concurrent sets all land', async () => {
  const d = createDinners(join(dir, 'b.json'));
  await Promise.all(['01', '02', '03', '04', '05'].map((n) => d.set('2026-12-' + n, 'Meal ' + n)));
  assert.equal(Object.keys(await createDinners(join(dir, 'b.json')).all()).length, 5);
});

test('a damaged file is kept as .bad and the store starts empty', async () => {
  const f = join(dir, 'c.json');
  writeFileSync(f, '{not json');
  const d = createDinners(f);
  assert.deepEqual(await d.all(), {});
  assert.equal(readFileSync(f + '.bad', 'utf8'), '{not json');
  await d.set('2026-12-01', 'Soup');
  assert.deepEqual(await createDinners(f).all(), { '2026-12-01': 'Soup' });
});

test('junk entries in the file are ignored', async () => {
  const f = join(dir, 'd.json');
  writeFileSync(f, JSON.stringify({ '2026-12-01': 'Soup', 'nope': 'x', '2026-12-02': 5, '2026-12-03': '  ' }));
  assert.deepEqual(await createDinners(f).all(), { '2026-12-01': 'Soup' });
});

test('recent: newest first, distinct, capped', () => {
  const m = { '2026-11-01': 'A', '2026-11-02': 'B', '2026-11-03': 'A', '2026-11-04': 'C' };
  assert.deepEqual(recentDinners(m), ['C', 'A', 'B']);
  assert.deepEqual(recentDinners(m, 2), ['C', 'A']);
});

test('valid JSON that is not an object is kept as .bad too', async () => {
  const f = join(dir, 'e.json');
  writeFileSync(f, '[1,2]');
  assert.deepEqual(await createDinners(f).all(), {});
  assert.equal(readFileSync(f + '.bad', 'utf8'), '[1,2]');
});

test('an unreadable file fails loudly instead of starting empty, and a later save does not overwrite it', async () => {
  const f = join(dir, 'f.json');
  mkdirSync(f); // reading a folder as a file: EISDIR
  const d = createDinners(f);
  await assert.rejects(d.all());
  await assert.rejects(d.set('2026-12-01', 'Soup'));
  assert.equal(existsSync(f + '.bad'), false);
});

test('a state read and a first save at the same moment keep the saved dinner', async () => {
  const f = join(dir, 'g.json');
  writeFileSync(f, JSON.stringify({ '2026-12-01': 'Soup' }));
  const d = createDinners(f);
  const [, , all] = await Promise.all([d.all(), d.set('2026-12-02', 'Stew'), d.all()]);
  assert.ok(all);
  assert.deepEqual(await createDinners(f).all(), { '2026-12-01': 'Soup', '2026-12-02': 'Stew' });
});
