// One-time Google sign-in for calendar edits: prints a refresh token for GOOGLE_REFRESH_TOKEN in the mini's server/.env.
// Usage, on the laptop: node tools/google-signin.js   (reads GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET from the environment or
// server/.env; never prints the secret). Desktop-app OAuth client, loopback redirect on 127.0.0.1, PKCE, scope calendar.events.
import { createServer } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/calendar.events';

// Resolves with the refresh token once the browser comes back to the loopback address. onUrl gets the address to open.
export function signIn({ clientId, clientSecret, onUrl, fetchFn = fetch, timeoutMs = 5 * 60_000 }) {
  const verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(16).toString('base64url');
  return new Promise((resolve, reject) => {
    const server = createServer(async (req, res) => {
      const q = new URL(req.url, 'http://127.0.0.1').searchParams;
      if (q.get('state') !== state || busy) { res.writeHead(404).end(); return; } // favicon, stray, forged or repeated requests
      busy = true; // a code is good once: a browser retry must not start a second exchange
      const finish = (err, token) => {
        res.writeHead(err ? 400 : 200, { 'content-type': 'text/plain; charset=utf-8' })
          .end(err ? 'Sign-in failed: ' + err.message + '\nSee the terminal.' : 'Signed in. You can close this tab and go back to the terminal.');
        clearTimeout(timer); server.close();
        err ? reject(err) : resolve(token);
      };
      if (!q.get('code')) return finish(new Error(q.get('error') || 'no code in the reply'));
      try {
        const r = await fetchFn(TOKEN_URL, { method: 'POST', body: new URLSearchParams({
          client_id: clientId, client_secret: clientSecret, code: q.get('code'), code_verifier: verifier,
          grant_type: 'authorization_code', redirect_uri: redirect,
        }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) return finish(new Error('token exchange failed: ' + (j.error || 'HTTP ' + r.status)));
        // Google only sends a refresh token with prompt=consent; without one the edits can't work
        if (!j.refresh_token) return finish(new Error('Google sent no refresh token'));
        finish(null, j.refresh_token);
      } catch (e) { finish(new Error('token exchange failed: ' + e.message)); }
    });
    let redirect, busy = false;
    const timer = setTimeout(() => { server.close(); reject(new Error('timed out waiting for the browser')); }, timeoutMs);
    server.listen(0, '127.0.0.1', () => {
      redirect = 'http://127.0.0.1:' + server.address().port;
      onUrl(AUTH_URL + '?' + new URLSearchParams({
        client_id: clientId, redirect_uri: redirect, response_type: 'code', scope: SCOPE, state,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
        access_type: 'offline', prompt: 'consent',
      }));
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let env = '';
  try { env = readFileSync(fileURLToPath(new URL('../server/.env', import.meta.url)), 'utf8'); } catch { /* no .env */ }
  // same rule as server/src/config.js: real env wins, KEY="value" -> value
  const get = (k) => process.env[k] || ((env.match(new RegExp('^\\s*' + k + '\\s*=\\s*(.*?)\\s*$', 'm')) || [])[1] || '').replace(/^(["'])(.*)\1$/, '$2');
  const clientId = get('GOOGLE_CLIENT_ID'), clientSecret = get('GOOGLE_CLIENT_SECRET');
  if (!clientId || !clientSecret) {
    console.error('Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (Desktop app OAuth client) in server/.env or the environment first. See README, "Calendar edits".');
    process.exit(1);
  }
  try {
    const token = await signIn({ clientId, clientSecret, onUrl: (url) => console.log('Open this address in a browser on this computer and sign in with John\'s Google account:\n\n' + url + '\n\nWaiting (5 minutes)...') });
    console.log('\nSigned in. Put this line in the mini\'s server/.env (it is a credential: don\'t share or commit it), then restart the service:\n\nGOOGLE_REFRESH_TOKEN=' + token);
  } catch (e) {
    console.error('\n' + e.message);
    process.exit(1);
  }
}
