// `node server/src/index.js` must start listening whatever the folder is called (a space, a link on the way).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('the server listens when started through a folder with a space in its name', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fd start '));
  symlinkSync(fileURLToPath(new URL('../..', import.meta.url)), join(dir, 'app'));
  const p = spawn('node', [join(dir, 'app', 'server', 'src', 'index.js')], { env: { ...process.env, NODE_ENV: 'test', PORT: '8197' }, timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const line = await new Promise((resolve) => { p.stdout.once('data', (d) => resolve(String(d))); p.once('exit', (c) => resolve('exited ' + c)); });
    assert.match(line, /^fridge-dashboard on http/);
  } finally { p.kill(); rmSync(dir, { recursive: true, force: true }); }
});
