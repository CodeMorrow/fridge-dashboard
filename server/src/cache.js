// TTL cache around an async fetcher. If the upstream fails, serve the last good value (stale: true)
// and don't retry for RETRY_MS, so a down service isn't hammered. Throws only if there has never been a good value.
const RETRY_MS = 30_000;

export function cached(ttlMs, fn) {
  let value, at = 0, retryAt = 0, has = false;
  const get = async () => {
    const now = Date.now();
    if (has && now - at < ttlMs) return { value, stale: false };
    if (has && now < retryAt) return { value, stale: true };
    try {
      value = await fn();
      has = true;
      at = Date.now();
      return { value, stale: false };
    } catch (err) {
      retryAt = Date.now() + RETRY_MS;
      if (has) return { value, stale: true };
      throw err;
    }
  };
  get.reset = () => { at = 0; retryAt = 0; }; // force a refetch on the next read (keeps the last value for stale fallback)
  return get;
}
