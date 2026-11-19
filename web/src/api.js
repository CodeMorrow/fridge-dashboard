// fetch with a hard timeout (no AbortController in Chrome 61).
export function req(method, url, body, ms) {
  const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms || 10000));
  const call = fetch(url, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  }).then((r) => {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  });
  return Promise.race([call, timeout]);
}
export const get = (url) => req('GET', url);
