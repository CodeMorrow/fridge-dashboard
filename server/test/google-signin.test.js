import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { signIn } from '../../tools/google-signin.js';

// Plays the browser: waits for the sign-in address, then calls the loopback redirect with the given query.
function run(fetchFn, query) {
  let browser;
  const p = signIn({ clientId: 'cid', clientSecret: 'sec', fetchFn, onUrl: (url) => { browser = (async () => {
    const u = new URL(url);
    await fetch(u.searchParams.get('redirect_uri') + '/?state=wrong&code=x'); // forged state is ignored
    const q = query(u.searchParams);
    return { url: u, res: await fetch(u.searchParams.get('redirect_uri') + '/?' + new URLSearchParams(q)) };
  })(); } });
  return p.then((token) => ({ token }), (err) => ({ err })).then(async (r) => ({ ...r, sent: await browser }));
}

test('google sign-in: PKCE loopback flow returns the refresh token', async () => {
  let body;
  const fetchFn = async (url, opts) => { body = opts.body; return new Response(JSON.stringify({ access_token: 'a', refresh_token: 'r1' })); };
  const { token, sent } = await run(fetchFn, (q) => ({ state: q.get('state'), code: 'c1' }));
  assert.equal(token, 'r1');
  const q = sent.url.searchParams;
  assert.equal(q.get('scope'), 'https://www.googleapis.com/auth/calendar.events');
  assert.match(q.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(q.get('code_challenge_method'), 'S256');
  assert.equal(q.get('access_type'), 'offline');
  assert.equal(body.get('code'), 'c1');
  assert.equal(body.get('redirect_uri'), q.get('redirect_uri'));
  assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'), q.get('code_challenge'));
});

test('google sign-in: refused consent and a missing refresh token fail', async () => {
  const never = async () => { throw new Error('should not exchange'); };
  const denied = await run(never, (q) => ({ state: q.get('state'), error: 'access_denied' }));
  assert.match(denied.err.message, /access_denied/);
  assert.equal(denied.sent.res.status, 400);
  const noRefresh = await run(async () => new Response(JSON.stringify({ access_token: 'a' })), (q) => ({ state: q.get('state'), code: 'c' }));
  assert.match(noRefresh.err.message, /no refresh token/);
});
