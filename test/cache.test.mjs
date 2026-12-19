import { test } from "node:test";
import assert from "node:assert/strict";
import { cacheKey, createSearchCache } from "../extension/lib/cache.js";

function memoryStorage() {
  const data = {};
  return {
    get: async (key) => ({ [key]: data[key] }),
    set: async (values) => Object.assign(data, values),
  };
}

test("an identical query in the same league is served from the cache for 300 s, then searched again", async () => {
  let now = 1_000_000;
  const cache = createSearchCache(memoryStorage(), () => now);
  const body = { query: { status: { option: "securable" } } };
  const key = cacheKey("Standard", body);
  assert.equal(await cache.get(key), null);
  await cache.set(key, { total: 4 });
  now += 299_000;
  assert.deepEqual(await cache.get(key), { total: 4 });
  now += 2_000;
  assert.equal(await cache.get(key), null);
});

test("a different body or league is a different entry", async () => {
  const cache = createSearchCache(memoryStorage());
  await cache.set(cacheKey("Standard", { a: 1 }), { total: 1 });
  assert.equal(await cache.get(cacheKey("Standard", { a: 2 })), null);
  assert.equal(await cache.get(cacheKey("Other", { a: 1 })), null);
});

test("expired entries are dropped when a new one is written", async () => {
  let now = 0;
  const storage = memoryStorage();
  const cache = createSearchCache(storage, () => now);
  await cache.set("old", { total: 1 });
  now = 400_000;
  await cache.set("new", { total: 2 });
  assert.deepEqual(Object.keys((await storage.get("searchCache")).searchCache), ["new"]);
});
