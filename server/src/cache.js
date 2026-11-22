// TTL cache around an async fetcher.
// - Concurrent callers share one in-flight fetch (no thundering herd).
// - If the upstream fails, serve the last good value (stale: true) and don't retry for RETRY_MS; with no good value yet,
//   callers during the backoff get the last error instead of hammering the upstream.
// - Once the TTL expires, the old value is served at once (stale: false, at says its age) while one fetch refreshes it in the
//   background; only the first-ever load, and a read after reset(), wait for the fetch.
// - After a failed refresh, the old value stays stale: true on every read (including the ones that start a retry) until a fetch succeeds.
// - Every result says when its value was fetched (at), so a stale copy can be shown with its real age.
// - reset() forces a refetch on the next read (it clears the TTL clock, not fetchedAt: the cached value's age is unchanged). A fetch that was already running when reset() was called may predate a write,
//   so its result is returned to its callers but never cached.
const RETRY_MS = 30_000;

export function cached(ttlMs, fn) {
  let value, at = 0, fetchedAt = 0, retryAt = 0, has = false, inflight = null, gen = 0, lastErr = null, dirty = false;
  const get = () => {
    const now = Date.now();
    if (has && now - at < ttlMs) return Promise.resolve({ value, stale: false, at: fetchedAt });
    if (now < retryAt) return has ? Promise.resolve({ value, stale: true, at: fetchedAt }) : Promise.reject(lastErr);
    if (inflight) return has && !dirty ? Promise.resolve({ value, stale: !!lastErr, at: fetchedAt }) : inflight;
    const myGen = gen;
    let p, settled = false;
    p = (async () => {
      try {
        const v = await fn();
        const t = Date.now(); // one reading: the reply and the stored copy must carry the same time (two reads can straddle a millisecond)
        if (myGen === gen) { value = v; has = true; dirty = false; lastErr = null; at = fetchedAt = t; }
        return { value: v, stale: false, at: t };
      } catch (err) {
        if (myGen !== gen) { // started before reset(): its failure says nothing about the fetch that replaced it
          if (has) return { value, stale: true, at: fetchedAt };
          throw err;
        }
        lastErr = err;
        retryAt = Date.now() + RETRY_MS;
        if (has) return { value, stale: true, at: fetchedAt };
        throw err;
      } finally {
        settled = true;
        if (inflight === p) inflight = null;
      }
    })();
    if (!settled) inflight = p; // a fetcher that throws synchronously has already settled: don't leave a finished promise parked here
    return has && !dirty ? Promise.resolve({ value, stale: !!lastErr, at: fetchedAt }) : p;
  };
  get.reset = () => { gen++; dirty = true; at = 0; retryAt = 0; inflight = null; };
  return get;
}
