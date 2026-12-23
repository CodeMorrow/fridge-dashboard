import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldReload, healthRetryMs, idleLimitMs, reloadWhenUp } from '../src/reload.js';

// nav/store mirror the page's N and S: these tests read the same fields the page passes in.
const base = { upMs: 20 * 3600e3, hour: 3, idleMs: 120_000, baseIdleMs: 60_000, nav: { view: 'home', sheetEl: null, touching: false }, store: { offline: false } };
const nav = (o) => ({ ...base.nav, ...o });

test('the daily reload happens in the 3 AM hour, when idle, after a long uptime', () => {
  assert.equal(shouldReload(base), true);
});

test('it never reloads while the screen is in use, at other hours, or soon after starting (so it cannot repeat every minute)', () => {
  assert.equal(shouldReload({ ...base, hour: 14 }), false);
  assert.equal(shouldReload({ ...base, hour: 2 }), false);
  assert.equal(shouldReload({ ...base, idleMs: 20_000 }), false);
  assert.equal(shouldReload({ ...base, nav: nav({ sheetEl: {} }) }), false);
  assert.equal(shouldReload({ ...base, nav: nav({ touching: true }) }), false);
  assert.equal(shouldReload({ ...base, upMs: 5 * 60_000 }), false); // just reloaded at 3:05: not again at 3:06
  assert.equal(shouldReload({ ...base, upMs: 5 * 3600e3 + 59 * 60_000 }), false);
});

test('it never reloads while the server is unreachable (Chrome would show its error page and the frame would stay blank)', () => {
  assert.equal(shouldReload({ ...base, store: { offline: true } }), false);
});

test('a half-typed keyboard draft gets the keyboard idle limit, not the 1 minute one', () => {
  assert.equal(shouldReload({ ...base, nav: nav({ view: 'keyboard' }), idleMs: 120_000 }), false); // 2 min into a draft: keep it
  assert.equal(shouldReload({ ...base, nav: nav({ view: 'keyboard' }), idleMs: 181_000 }), true); // past the 3 min keyboard limit
  assert.equal(idleLimitMs('keyboard', 60_000), 180_000); // the same limit that sends the keyboard back home
});

test('a failed health check backs off: 1, 2, 4, 8 minutes, then every 10', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(healthRetryMs), [60e3, 120e3, 240e3, 480e3, 600e3, 600e3]);
});

test('a missed 3 AM reload is retried at 4 and 5; after 30 h up it happens at the next idle moment, any hour', () => {
  assert.equal(shouldReload({ ...base, hour: 4 }), true);
  assert.equal(shouldReload({ ...base, hour: 5 }), true);
  assert.equal(shouldReload({ ...base, hour: 6 }), false);
  assert.equal(shouldReload({ ...base, hour: 14, upMs: 30 * 3600e3 }), true);
  assert.equal(shouldReload({ ...base, hour: 14, upMs: 30 * 3600e3 - 60_000 }), false); // just under 30 h: waits for the night window
  assert.equal(shouldReload({ ...base, hour: 5, upMs: 3 * 3600e3 }), false); // reloaded at 3: not again at 5
  assert.equal(shouldReload({ ...base, hour: 14, upMs: 30 * 3600e3, idleMs: 20_000 }), false); // still never while in use
  assert.equal(shouldReload({ ...base, hour: 14, upMs: 30 * 3600e3, store: { offline: true } }), false);
});

test('reloadWhenUp: no reload while the server does not answer, one once it does', async () => {
  let pings = 0, reloads = 0;
  await new Promise((done) => reloadWhenUp(() => (++pings < 3 ? Promise.reject(new Error('down')) : Promise.resolve()), () => { reloads++; done(); }, 5));
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual([pings, reloads], [3, 1]);
});
