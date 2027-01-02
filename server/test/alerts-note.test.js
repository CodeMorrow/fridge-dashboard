import { test } from 'node:test';
import assert from 'node:assert/strict';

// Its own file: the server reads WEATHER when imported.
test('a weather-alert feed that never answers puts a note on the frame after 15 minutes, and health says "down", then "ok" once it answers', async (t) => {
  Object.assign(process.env, { NODE_ENV: 'test', WEATHER: 'live', LAT: '41', LON: '-96' });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const real = globalThis.fetch;
  let answers = false;
  globalThis.fetch = (url, opts) => (String(url).startsWith('http://127.0.0.1') ? real(url, opts) : answers ? Promise.resolve(new Response('{"features":[]}')) : Promise.reject(new Error('down')));
  t.mock.method(console, 'error', () => {});
  const { server, attention } = await import('../src/index.js');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const health = async () => (await real(`http://127.0.0.1:${server.address().port}/api/health`)).json();
    const first = await health();
    assert.deepEqual([first.upstream.alerts, first.attention], ['down', []]);
    t.mock.timers.tick(15 * 60_000 + 1);
    assert.deepEqual(attention(), ['Weather alerts not loading, check a weather app']);
    answers = true;
    const back = await health();
    assert.deepEqual([back.upstream.alerts, back.attention], ['ok', []]);
  } finally { globalThis.fetch = real; server.closeAllConnections(); server.close(); }
});
