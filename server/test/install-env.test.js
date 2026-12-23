// The installer reads PORT and HOST from server/.env itself (for its health check): it must see what the server sees.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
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
