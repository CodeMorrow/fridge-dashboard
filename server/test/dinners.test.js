import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync, rmSync, chmodSync } from 'node:fs';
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

test('a damaged file is kept as .bad-<time> and the store starts empty; a second one (valid JSON, not an object) keeps the first', async () => {
  const sub = join(dir, 'damaged'); mkdirSync(sub);
  const f = join(sub, 'c.json');
  const bads = () => readdirSync(sub).filter((n) => n.startsWith('c.json.bad-')).sort();
  writeFileSync(f, '{not json');
  const d = createDinners(f);
  assert.deepEqual(await d.all(), {});
  assert.deepEqual(bads().map((n) => readFileSync(join(sub, n), 'utf8')), ['{not json']);
  await d.set('2026-12-01', 'Soup');
  assert.deepEqual(await createDinners(f).all(), { '2026-12-01': 'Soup' });
  await new Promise((r) => setTimeout(r, 5)); // a different millisecond, so a different name
  writeFileSync(f, '[]');
  assert.deepEqual(await createDinners(f).all(), {});
  assert.deepEqual(bads().map((n) => readFileSync(join(sub, n), 'utf8')).sort(), ['[]', '{not json']);
});

test('a damaged file that cannot be moved aside fails loudly instead of being overwritten later', { skip: process.getuid?.() === 0 }, async () => {
  const sub = join(dir, 'locked'); mkdirSync(sub);
  const f = join(sub, 'd.json');
  writeFileSync(f, '{not json');
  chmodSync(sub, 0o500); // read-only folder: the rename fails
  try {
    const d = createDinners(f);
    await assert.rejects(d.all());
    await assert.rejects(d.set('2026-12-01', 'Soup'));
    assert.equal(readFileSync(f, 'utf8'), '{not json');
  } finally { chmodSync(sub, 0o700); }
});

test('junk entries in the file are ignored, and the journal says how many', async (t) => {
  const f = join(dir, 'd.json');
  writeFileSync(f, JSON.stringify({ '2026-12-01': 'Soup', 'nope': 'x', '2026-12-02': 5, '2026-12-03': '  ' }));
  const log = t.mock.method(console, 'error', () => {});
  assert.deepEqual(await createDinners(f).all(), { '2026-12-01': 'Soup' });
  assert.ok(log.mock.calls.some((c) => /^dinners: 3 entries not of the form/.test(c.arguments.join(' '))));
});

test('recent: newest first, distinct, capped', () => {
  const m = { '2026-11-01': 'A', '2026-11-02': 'B', '2026-11-03': 'A', '2026-11-04': 'C' };
  assert.deepEqual(recentDinners(m), ['C', 'A', 'B']);
  assert.deepEqual(recentDinners(m, 2), ['C', 'A']);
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
