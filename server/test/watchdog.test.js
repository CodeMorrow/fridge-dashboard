import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../deploy/watchdog.sh', import.meta.url));

// Stub systemctl (active or not; logs a restart) and curl (answers or not; logs the URL), first on PATH.
function run({ active = true, answers = [false, false], env = 'HOST=192.168.50.20\nPORT=8090\n' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'fridge-wd-'));
  try {
    const bin = join(root, 'bin'), app = join(root, 'app');
    mkdirSync(bin); mkdirSync(join(app, 'server'), { recursive: true });
    writeFileSync(join(app, 'server', '.env'), env);
    writeFileSync(join(root, 'answers'), answers.map((a) => (a ? 0 : 7)).join('\n') + '\n');
    writeFileSync(join(bin, 'systemctl'), `#!/bin/sh\n[ "$1" = is-active ] && exit ${active ? 0 : 3}\necho "$@" >> "${root}/restarts"\n`);
    writeFileSync(join(bin, 'curl'), `#!/bin/sh\nfor a; do u="$a"; done\necho "$u" >> "${root}/urls"\nc=$(head -1 "${root}/answers"); sed -i.b 1d "${root}/answers"; exit $c\n`);
    chmodSync(join(bin, 'systemctl'), 0o755); chmodSync(join(bin, 'curl'), 0o755);
    const r = spawnSync('bash', [script], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, APP_DIR: app, RETRY_S: '0' }, encoding: 'utf8' });
    const read = (f) => (existsSync(join(root, f)) ? readFileSync(join(root, f), 'utf8').trim().split('\n') : []);
    return { status: r.status, stderr: r.stderr, restarts: read('restarts'), urls: read('urls') };
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('watchdog: an answering server is left alone', () => {
  const r = run({ answers: [true] });
  assert.equal(r.status, 0);
  assert.deepEqual(r.restarts, []);
  assert.deepEqual(r.urls, ['http://192.168.50.20:8090/api/health']);
});

test('watchdog: one miss is retried, not restarted', () => {
  const r = run({ answers: [false, true] });
  assert.deepEqual(r.restarts, []);
  assert.equal(r.urls.length, 2);
});

test('watchdog: two misses restart the service', () => {
  const r = run({ answers: [false, false] });
  assert.deepEqual(r.restarts, ['restart fridge-dashboard']);
  assert.match(r.stderr, /restarting/);
});

test('watchdog: a stopped service is not its business; 0.0.0.0 and no PORT check localhost:8080', () => {
  assert.deepEqual(run({ active: false }).urls, []);
  assert.deepEqual(run({ answers: [true], env: 'HOST=0.0.0.0\n' }).urls, ['http://127.0.0.1:8080/api/health']);
});
