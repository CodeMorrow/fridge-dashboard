// JSON over XMLHttpRequest with a real timeout. Unlike a fetch raced against a timer, the browser itself aborts the request when it
// times out (Chrome 61 has no AbortController for fetch), so a stalled connection is closed instead of piling up: the browser only
// allows a handful of connections to one host, and leaked ones would eventually block taps.
// Writes carry x-dashboard (the server refuses writes without it: cross-site request forgery) and wait longer than the
// server's own 10 s upstream timeout, so the server's error arrives before ours gives up.
export function req(method, url, body, ms) {
  const write = method !== 'GET';
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(method, url);
    x.timeout = ms || (write ? 25000 : 10000);
    if (write) x.setRequestHeader('x-dashboard', '1');
    if (body) x.setRequestHeader('content-type', 'application/json');
    x.onload = () => {
      if (x.status < 200 || x.status >= 300) return reject(new Error('HTTP ' + x.status));
      try { resolve(JSON.parse(x.responseText)); } catch (e) { reject(e); }
    };
    x.onerror = () => reject(new Error('network'));
    x.ontimeout = () => reject(new Error('timeout'));
    x.onabort = () => reject(new Error('aborted')); // the browser can abort on its own (navigation, network change): settle, or callers stay "busy" forever
    x.send(body ? JSON.stringify(body) : null);
  });
}
export const get = (url) => req('GET', url);
