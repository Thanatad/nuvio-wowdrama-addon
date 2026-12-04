/**
 * Small in-memory cache with stale-while-revalidate semantics.
 *
 * - fresh entry  -> returned immediately
 * - stale entry  -> returned immediately, refreshed in the background
 * - missing entry-> the first caller waits for the loader; other callers
 *                   share the same in-flight promise
 *
 * The upstream site (wow-drama.com) is served with `cache-control: no-cache`
 * and often takes 5-25 seconds to answer. Serving a stale catalog instantly
 * while refreshing in the background keeps the addon responsive and stops
 * Nuvio/Stremio from timing out and showing empty catalogs.
 */
export function createCache({ max = 500 } = {}) {
  const entries = new Map();

  function touch(key, entry) {
    if (entries.get(key) !== entry) return;
    entries.delete(key);
    entries.set(key, entry);
  }

  function prune() {
    const now = Date.now();
    for (const [key, entry] of entries) {
      if (!entry.pending && entry.staleUntil <= now) entries.delete(key);
    }
    if (entries.size <= max) return;

    // Evict least-recently-used entries, but never an in-flight request.
    for (const [key, entry] of entries) {
      if (entries.size <= max) break;
      if (!entry.pending) entries.delete(key);
    }
  }

  function schedule(key, entry) {
    if (entry.pending) return entry.pending;

    const run = Promise.resolve()
      .then(entry.loader)
      .then((value) => {
        const now = Date.now();
        entry.value = value;
        entry.hasValue = true;
        entry.freshUntil = now + entry.ttl;
        entry.staleUntil = now + entry.ttl + entry.staleTtl;
        entry.error = null;
        entry.pending = null;
        return value;
      })
      .catch((error) => {
        entry.pending = null;
        entry.error = error;
        entry.freshUntil = 0;
        // Keep the entry around briefly so a failed refresh can retry.
        entry.staleUntil = Math.max(entry.staleUntil, Date.now() + 30_000);

        if (entry.hasValue && entry.serveStaleOnError) {
          // Degrade gracefully: an old catalog is better than an empty one.
          return entry.value;
        }
        if (entries.get(key) === entry) entries.delete(key);
        throw error;
      });

    entry.pending = run;
    return run;
  }

  async function get(
    key,
    { ttl, staleTtl = 0, loader, serveStaleOnError = true },
  ) {
    const now = Date.now();
    let entry = entries.get(key);

    if (!entry) {
      entry = {
        value: undefined,
        hasValue: false,
        freshUntil: 0,
        staleUntil: 0,
        ttl,
        staleTtl,
        loader,
        serveStaleOnError,
        pending: null,
        error: null,
      };
      entries.set(key, entry);
      if (entries.size > max) prune();
      return schedule(key, entry);
    }

    touch(key, entry);
    entry.loader = loader;
    entry.ttl = ttl;
    entry.staleTtl = staleTtl;
    entry.serveStaleOnError = serveStaleOnError;

    if (entry.hasValue && entry.freshUntil > now) return entry.value;

    if (entry.hasValue && entry.staleUntil > now) {
      // Serve immediately; refresh in the background. Never let a failed
      // background refresh become an unhandled rejection (Node exits on
      // those by default), because the caller already has the stale value.
      schedule(key, entry).catch(() => {});
      return entry.value;
    }

    if (entry.pending) return entry.pending;
    return schedule(key, entry);
  }

  /**
   * Start a background refresh if the key is known and not already loading.
   *
   * Resolves with a status object instead of rejecting so fire-and-forget
   * callers cannot crash the process. Entries that are still fresh (or within
   * `refreshBeforeMs` of expiring) are skipped.
   */
  function revalidate(key, { refreshBeforeMs = 0 } = {}) {
    const entry = entries.get(key);
    if (!entry) return Promise.resolve({ ok: false, missing: true });

    if (entry.hasValue && entry.freshUntil - refreshBeforeMs > Date.now()) {
      return Promise.resolve({ ok: true, skipped: true });
    }

    return schedule(key, entry).then(
      (value) => ({ ok: true, value }),
      (error) => ({ ok: false, error }),
    );
  }

  function remove(key) {
    entries.delete(key);
  }

  function has(key) {
    return entries.has(key);
  }

  function size() {
    return entries.size;
  }

  return { get, revalidate, delete: remove, has, size };
}
