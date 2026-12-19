const KEY = "searchCache";
export const CACHE_TTL_MS = 300 * 1000;

export function cacheKey(league, body) {
  return league + "\n" + JSON.stringify(body);
}

export function createSearchCache(storage, clock = () => Date.now()) {
  const fresh = (entries) => Object.fromEntries(Object.entries(entries).filter(([, e]) => clock() - e.at < CACHE_TTL_MS));
  return {
    async get(key) {
      const entry = ((await storage.get(KEY))[KEY] || {})[key];
      return entry && clock() - entry.at < CACHE_TTL_MS ? entry.value : null;
    },
    async set(key, value) {
      const entries = fresh((await storage.get(KEY))[KEY] || {});
      entries[key] = { at: clock(), value };
      await storage.set({ [KEY]: entries });
    },
  };
}
