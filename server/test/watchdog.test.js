import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../deploy/watchdog.sh', import.meta.url));

// Stub systemctl (active or not; MainPID 4242; logs a restart), ss (the process's listening socket) and curl (answers or not; logs the URL), first on PATH.
function run({ active = true, answers = [false, false], listen = '192.168.50.20:8090' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'fridge-wd-'));
  try {
    const bin = join(root, 'bin');
    mkdirSync(bin);
    writeFileSync(join(root, 'answers'), answers.map((a) => (a ? 0 : 7)).join('\n') + '\n');
    writeFileSync(join(bin, 'systemctl'), `#!/bin/sh\n[ "$1" = is-active ] && exit ${active ? 0 : 3}\n[ "$1" = show ] && { echo 4242; exit 0; }\necho "$@" >> "${root}/restarts"\n`);
    writeFileSync(join(bin, 'ss'), `#!/bin/sh\necho 'LISTEN 0 511 127.0.0.53%lo:53 0.0.0.0:* users:(("systemd-resolve",pid=424,fd=14))'\n${listen ? `echo 'LISTEN 0 511 ${listen} 0.0.0.0:* users:(("node",pid=4242,fd=21))'` : ''}\n`);
    writeFileSync(join(bin, 'curl'), `#!/bin/sh\nfor a; do u="$a"; done\necho "$u" >> "${root}/urls"\nc=$(head -1 "${root}/answers"); sed -i.b 1d "${root}/answers"; exit $c\n`);
    for (const f of ['systemctl', 'ss', 'curl']) chmodSync(join(bin, f), 0o755);
    const r = spawnSync('bash', [script], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, RETRY_S: '0' }, encoding: 'utf8' });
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

test('watchdog: a stopped service is not its business', () => {
  assert.deepEqual(run({ active: false }).urls, []);
});

test('watchdog: checks where the process really listens (wildcard on the loopback, IPv6 in brackets), not the .env', () => {
  assert.deepEqual(run({ answers: [true], listen: '0.0.0.0:9000' }).urls, ['http://127.0.0.1:9000/api/health']);
  assert.deepEqual(run({ answers: [true], listen: '*:9000' }).urls, ['http://127.0.0.1:9000/api/health']);
  assert.deepEqual(run({ answers: [true], listen: '[::]:9000' }).urls, ['http://127.0.0.1:9000/api/health']);
  assert.deepEqual(run({ answers: [true], listen: '[fd00::5]:8080' }).urls, ['http://[fd00::5]:8080/api/health']);
});

test('watchdog: a running process with no listening socket counts as a miss', () => {
  const r = run({ listen: '' });
  assert.deepEqual(r.urls, []);
  assert.deepEqual(r.restarts, ['restart fridge-dashboard']);
});
