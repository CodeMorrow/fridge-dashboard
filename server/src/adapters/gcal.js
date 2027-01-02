// Google Calendar API v3 over raw fetch, signed in with a refresh token (tools/google-signin.js makes one). The client secret, refresh
// token and access token are credentials: never log them or put them in an error.
import { FETCH_MS } from '../http-util.js';
import { apiError } from './todoist.js';
import { logProblem, logOk } from '../log.js';

export function createGcal({ clientId, clientSecret, refreshToken, base = 'https://www.googleapis.com/calendar/v3', tokenUrl = 'https://oauth2.googleapis.com/token', fetchFn = fetch }) {
  let token = null, until = 0, signedIn = 'unknown', pending = null; // signedIn: 'ok' | 'expired' (Google refused the sign-in) | 'unknown'
  // Calls that need a token at the same time share one request (during a sign-in outage each would otherwise wait up to 10 s on its own).
  const accessToken = () => (token && Date.now() < until ? Promise.resolve(token) : (pending ??= fetchToken().finally(() => { pending = null; })));
  async function fetchToken() {
    let res;
    try {
      res = await fetchFn(tokenUrl, { method: 'POST', body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }), signal: AbortSignal.timeout(FETCH_MS) });
    } catch { throw apiError(0, 'google sign-in unreachable'); }
    const j = await res.json().catch(() => ({}));
    // invalid_grant: the refresh token was revoked or expired (password change, app still in Testing mode): sign in again
    if (j.error === 'invalid_grant' || j.error === 'invalid_client') signedIn = 'expired'; // token revoked, or the client secret changed: a person must act
    if (!res.ok || !j.access_token) throw apiError(502, 'google sign-in failed: ' + (j.error === 'invalid_grant' ? 'sign in again (README, "Calendar edits")' : 'HTTP ' + res.status));
    token = j.access_token;
    signedIn = 'ok';
    until = Date.now() + Math.max(0, (j.expires_in || 3600) - 60) * 1000;
    return token;
  }

  async function call(method, path, body, retried) {
    let res;
    try {
      res = await fetchFn(base + path, {
        method,
        headers: { authorization: 'Bearer ' + (await accessToken()), ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(FETCH_MS),
      });
    } catch (e) { if (e.status !== undefined) throw e; throw apiError(0, 'google calendar unreachable'); }
    if (res.status === 401 && !retried) { token = null; return call(method, path, body, true); } // access token revoked early: one fresh one
    if (res.status === 204) return null;
    const j = await res.json().catch(() => null);
    if (!res.ok) throw apiError(res.status, (j && j.error && j.error.message) || 'HTTP ' + res.status);
    return j;
  }

  const cal = (calId) => '/calendars/' + encodeURIComponent(calId) + '/events';
  const ev = (calId, id) => cal(calId) + '/' + encodeURIComponent(id);
  return {
    signedIn: () => signedIn,
    // Edits are rare, so a dead refresh token would otherwise go unseen for weeks: index.js asks for a fresh token every few hours.
    check: () => { token = null; return accessToken().then(() => logOk('google sign-in'), (e) => logProblem('google sign-in', e)); },
    // every event with this iCal UID: a series' master and its edited instances, or one event
    byUid: async (calId, uid) => (await call('GET', cal(calId) + '?iCalUID=' + encodeURIComponent(uid))).items || [],
    // one instance of a series by the start it was first given (RFC 3339, or a date for an all-day series)
    instance: async (calId, id, originalStart) => ((await call('GET', ev(calId, id) + '/instances?originalStart=' + encodeURIComponent(originalStart))).items || [])[0] || null,
    insert: (calId, body) => call('POST', cal(calId), body),
    patch: (calId, id, body) => call('PATCH', ev(calId, id), body),
    move: (calId, id, toCalId) => call('POST', ev(calId, id) + '/move?destination=' + encodeURIComponent(toCalId)),
    remove: (calId, id) => call('DELETE', ev(calId, id)),
  };
}
