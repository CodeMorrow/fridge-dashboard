import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

// Runs the real server with a stubbed fetch and a live calendar, and asks /api/health first thing after start.
const start = (port, env) => new Promise((resolve, reject) => {
  const p = spawn(process.execPath, ['--import', fileURLToPath(new URL('./fixtures/stub-fetch.mjs', import.meta.url)), fileURLToPath(new URL('../src/index.js', import.meta.url))],
    { env: { ...process.env, NODE_ENV: 'test', PORT: String(port), ICAL_URLS: 'Fam=https://x.test/a.ics', ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  p.once('error', reject);
  p.once('exit', (c) => reject(new Error(`server exited (${c}) before it was listening; is port ${port} busy?`)));
  p.stdout.on('data', (d) => /fridge-dashboard on/.test(d) && resolve(p));
});

// kill and wait, unless the server has already exited (then 'exit' will never fire again)
const stop = async (p) => { if (p.exitCode === null && p.signalCode === null) { p.kill(); await once(p, 'exit'); } };

test('health: reads the sources before answering, so a fresh start is "ok", not "down"', async () => {
  const p = await start(28431, {});
  try {
    const h = await (await fetch('http://127.0.0.1:28431/api/health')).json();
    assert.equal(h.upstream.calendar, 'ok');
  } finally { await stop(p); }
});

test('health: a source that never answers cannot hold the answer past about 3 s', async () => {
  const p = await start(28432, { STUB_FETCH: 'hang' });
  try {
    const t = Date.now();
    const h = await (await fetch('http://127.0.0.1:28432/api/health')).json();
    const took = Date.now() - t;
    assert.equal(h.ok, true);
    assert.equal(h.upstream.calendar, 'down');
    assert.ok(took >= 2500 && took < 6000, `took ${took} ms`);
  } finally { await stop(p); }
});

test('state: a calendar that hangs since a restart is "down", not an empty week', async () => {
  const p = await start(28434, { STUB_FETCH: 'hang' });
  try {
    const s = await (await fetch('http://127.0.0.1:28434/api/state')).json();
    assert.deepEqual([s.calendar.events, s.down.calendar, s.asOf.calendar], [[], true, null]);
  } finally { await stop(p); }
});

test(`attention: a backup stamp over 26 h old puts "The nightly backup didn't run" on the frame; a fresh one or none says nothing`, async () => {
  const { mkdtempSync, writeFileSync, utimesSync, lutimesSync, symlinkSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'fridge-stamp-')), stamp = join(dir, 'last-backup');
  const p = await start(28433, { BACKUP_STAMP: stamp });
  const ask = async () => (await (await fetch('http://127.0.0.1:28433/api/health')).json()).attention;
  try {
    assert.deepEqual(await ask(), []); // no stamp yet
    writeFileSync(stamp, '');
    assert.deepEqual(await ask(), []);
    const old = (Date.now() - 27 * 36e5) / 1000;
    utimesSync(stamp, old, old);
    assert.deepEqual(await ask(), ["The nightly backup didn't run"]);
    rmSync(stamp); symlinkSync(join(dir, 'gone'), stamp); lutimesSync(stamp, old, old); // a dangling link still goes stale
    assert.deepEqual(await ask(), ["The nightly backup didn't run"]);
  } finally { await stop(p); rmSync(dir, { recursive: true, force: true }); }
});

test('attention: a damaged dinners file puts "Saved dinners were lost" on the frame, across a restart, until the kept copy is removed', async () => {
  const { mkdtempSync, writeFileSync, readdirSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'fridge-dinners-')), file = join(dir, 'dinners.json');
  const get = async (path) => (await (await fetch('http://127.0.0.1:28435/api/' + path)).json()).attention;
  writeFileSync(file, '{"2026-12-11":');
  let p = await start(28435, { DINNERS_FILE: file });
  try {
    assert.deepEqual(await get('state'), ['Saved dinners were lost']); // the read that finds the damage reports it at once
    await stop(p);
    p = await start(28435, { DINNERS_FILE: file });
    assert.deepEqual(await get('health'), ['Saved dinners were lost']);
    readdirSync(dir).forEach((n) => rmSync(join(dir, n)));
    assert.deepEqual(await get('health'), []);
    rmSync(dir, { recursive: true });
    assert.deepEqual(await get('health'), []); // no data folder yet
  } finally { await stop(p); rmSync(dir, { recursive: true, force: true }); }
});
