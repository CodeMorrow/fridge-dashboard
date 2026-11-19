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
