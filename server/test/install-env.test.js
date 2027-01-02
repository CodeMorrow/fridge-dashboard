// The installer reads PORT and HOST from server/.env itself (for its health check): it must see what the server sees.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fn = readFileSync(new URL('../../deploy/install-linux.sh', import.meta.url), 'utf8').match(/^env_get\(\) .*$/m)[0];

test('install-linux.sh env_get: spaces, quotes, CRLF and a repeated name read as the server reads them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fd-env-'));
  try {
    mkdirSync(join(dir, 'server'));
    writeFileSync(join(dir, 'server', '.env'), '# PORT=1\n  PORT = 9090 \r\nHOST="192.0.2.5"\nPORT=7070\nQ=\' 81 \'\n');
    const r = spawnSync('bash', ['-c', `set -euo pipefail; ${fn}\necho "[$(env_get PORT)][$(env_get HOST)][$(env_get NOPE)][$(env_get Q)]"`], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.stdout, '[9090][192.0.2.5][][81]\n', r.stderr);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('install-linux.sh makes the staged copy readable to the service before the swap', () => {
  const script = readFileSync(new URL('../../deploy/install-linux.sh', import.meta.url), 'utf8');
  const line = script.split('\n').find((l) => l.startsWith('chmod -R') && l.includes('"$stage"'));
  assert.ok(line && script.indexOf(line) > script.indexOf('"$SRC/" "$stage/"') && script.indexOf(line) < script.indexOf('\nswapping=1'));
  const dir = mkdtempSync(join(tmpdir(), 'fridge-stage-'));
  mkdirSync(join(dir, 'server'), { mode: 0o700 });
  writeFileSync(join(dir, 'server', 'a.js'), '', { mode: 0o600 });
  writeFileSync(join(dir, 'server', 'run.sh'), '', { mode: 0o700 });
  assert.equal(spawnSync('bash', ['-c', line], { env: { ...process.env, stage: dir } }).status, 0);
  assert.deepEqual(['', 'server', 'server/a.js', 'server/run.sh'].map((p) => statSync(join(dir, p)).mode & 0o777), [0o755, 0o755, 0o644, 0o755]);
  rmSync(dir, { recursive: true });
});

test('an empty or blank HOST= listens on loopback, not on every interface', () => {
  const script = `const { config } = await import(${JSON.stringify(new URL('../src/config.js', import.meta.url).href)}); process.stdout.write(config.host);`;
  for (const HOST of ['', '  ']) {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, NODE_ENV: 'test', HOST }, encoding: 'utf8', timeout: 10000 });
    assert.equal(r.stdout, '127.0.0.1', r.stderr);
  }
});
