import { N } from './nav.js';

// JSON over XMLHttpRequest with a real timeout. Unlike a fetch raced against a timer, the browser itself aborts the request when it
// times out (Chrome 61 has no AbortController for fetch), so a stalled connection is closed instead of piling up: the browser only
// allows a handful of connections to one host, and leaked ones would eventually block taps.
// Writes carry x-dashboard (the server refuses writes without it: cross-site request forgery) and wait longer than the
// server's own 10 s upstream timeout, so the server's error arrives before ours gives up. A read waits longer than that too (15 s): the
// server may answer with its last good copy only once a slow source has timed out, and giving up first would show "Offline".
export function req(method, url, body, ms) {
  const write = method !== 'GET';
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(method, url);
    x.timeout = ms || (write ? 25000 : 15000);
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

// A page error goes to the server log (journalctl): nobody reads the frame's console. Each distinct message once per load (5 at most), so a
// broken view redrawing every minute sends it once. Only the error's own text and where it was thrown, never event or list text.
// A page that can't reach the server can't report; the 3 AM reload and the "Something went wrong" screen still cover that.
const sent = new Set();
export function report(where, e) {
  console.error(where, e);
  const msg = ((where ? where + ': ' : '') + String((e && e.message) || e)).slice(0, 160);
  if (sent.has(msg) || sent.size >= 5) return; // at most 5 per load: an error whose text changes each time must not use up the write budget the lists need
  sent.add(msg);
  const at = String((e && e.stack) || '').match(/([^/\s(]+\.js):(\d+:\d+)/); // the top frame: file and line:column (the build is one line)
  req('POST', '/api/clientlog', { msg, src: at ? at[1] : '', line: at ? at[2] : '', view: N.view }).catch(() => {});
}
