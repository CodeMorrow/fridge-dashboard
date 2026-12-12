// Reads a response body but stops (and cancels the download) once it passes maxBytes, so a huge or endless response can't fill memory.
export async function readCapped(res, maxBytes, what = 'response') {
  const tooBig = () => new Error(what + ' too large');
  if (Number(res.headers.get('content-length')) > maxBytes) throw tooBig();
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) { await reader.cancel(); throw tooBig(); }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export const FETCH_MS = 10_000; // every upstream call gives up after this

// GET `url` and return its body (at most maxBytes) as text. Errors are named after `what` and never carry the URL (an iCal URL is a secret).
export async function getText(url, what, maxBytes, headers) {
  let res;
  try { res = await fetch(url, { headers, signal: AbortSignal.timeout(FETCH_MS) }); } catch { throw new Error(what + ' fetch failed'); }
  if (!res.ok) throw new Error(what + ' HTTP ' + res.status);
  return readCapped(res, maxBytes, what);
}
