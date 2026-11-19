// fetch with a hard timeout (no AbortController in Chrome 61).
// Writes carry x-dashboard (the server refuses writes without it: cross-site request forgery) and wait longer than the
// server's own 10 s upstream timeout, so the server's error arrives before ours gives up.
export function req(method, url, body, ms) {
  const write = method !== 'GET';
  const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms || (write ? 25000 : 10000)));
  const headers = {};
  if (write) headers['x-dashboard'] = '1';
  if (body) headers['content-type'] = 'application/json';
  const call = fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined }).then((r) => {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  });
  return Promise.race([call, timeout]);
}
export const get = (url) => req('GET', url);
