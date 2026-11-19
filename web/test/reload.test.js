import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldReload, healthRetryMs } from '../src/reload.js';

const base = { upMs: 20 * 3600e3, hour: 3, idleMs: 120_000, idleLimitMs: 60_000, sheetOpen: false, touching: false, offline: false };

test('the daily reload happens in the 3 AM hour, when idle, after a long uptime', () => {
  assert.equal(shouldReload(base), true);
});

test('it never reloads while the screen is in use, at other hours, or soon after starting (so it cannot repeat every minute)', () => {
  assert.equal(shouldReload({ ...base, hour: 14 }), false);
  assert.equal(shouldReload({ ...base, hour: 2 }), false);
  assert.equal(shouldReload({ ...base, idleMs: 20_000 }), false);
  assert.equal(shouldReload({ ...base, sheetOpen: true }), false);
  assert.equal(shouldReload({ ...base, touching: true }), false);
  assert.equal(shouldReload({ ...base, upMs: 5 * 60_000 }), false); // just reloaded at 3:05: not again at 3:06
  assert.equal(shouldReload({ ...base, upMs: 5 * 3600e3 + 59 * 60_000 }), false);
});

test('it never reloads while the server is unreachable (Chrome would show its error page and the frame would stay blank)', () => {
  assert.equal(shouldReload({ ...base, offline: true }), false);
});

test('a half-typed keyboard draft gets the keyboard idle limit, not the 1 minute one', () => {
  assert.equal(shouldReload({ ...base, idleMs: 120_000, idleLimitMs: 180_000 }), false);
});

test('a failed health check backs off: 1, 2, 4, 8 minutes, then every 10', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(healthRetryMs), [60e3, 120e3, 240e3, 480e3, 600e3, 600e3]);
});
