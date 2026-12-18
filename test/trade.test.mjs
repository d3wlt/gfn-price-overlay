import { test } from "node:test";
import assert from "node:assert/strict";
import { createBudget, searchAndFetch } from "../extension/lib/trade.js";

function memoryStorage() {
  const store = {};
  return { get: async (k) => ({ [k]: store[k] }), set: async (o) => Object.assign(store, JSON.parse(JSON.stringify(o))) };
}

function tradeServer(state) {
  const urls = [];
  const headers = (policy) => ({
    "X-Rate-Limit-Ip": policy === "search" ? "5:10:60,15:60:300,30:300:1800,600:21600:3600" : "12:4:10,16:12:300,50:300:300,1000:21600:1800",
    "X-Rate-Limit-Ip-State": state[policy],
  });
  const fetchImpl = async (url) => {
    urls.push(url);
    if (url.includes("/search/")) return new Response(JSON.stringify({ id: "q", total: 1, result: ["a"] }), { headers: headers("search") });
    return new Response(JSON.stringify({ result: [] }), { headers: headers("fetch") });
  };
  return { urls, fetchImpl };
}

test("the sixth check within 10 s waits instead of hitting the trade site", async () => {
  let now = 1_000_000;
  const budget = createBudget(memoryStorage(), () => now);
  const server = tradeServer({ search: "1:10:0,1:60:0,1:300:0,1:21600:0", fetch: "1:4:0,1:12:0,1:300:0,1:21600:0" });
  for (let i = 0; i < 5; i++) {
    await searchAndFetch({ league: "L", body: {}, limit: 10, fetchImpl: server.fetchImpl, budget });
    now += 1000;
  }
  assert.equal(server.urls.length, 10);
  await assert.rejects(
    searchAndFetch({ league: "L", body: {}, limit: 10, fetchImpl: server.fetchImpl, budget }),
    (err) => err.stage === "trade" && /wait 5 s/.test(err.message)
  );
  assert.equal(server.urls.length, 10);
  now += 5000;
  await searchAndFetch({ league: "L", body: {}, limit: 10, fetchImpl: server.fetchImpl, budget });
  assert.equal(server.urls.length, 12);
});

test("searches made elsewhere on the same IP, seen in the state header, also count", async () => {
  let now = 1_000_000;
  const budget = createBudget(memoryStorage(), () => now);
  const server = tradeServer({ search: "15:10:0,15:60:0,15:300:0,15:21600:0", fetch: "1:4:0,1:12:0,1:300:0,1:21600:0" });
  await searchAndFetch({ league: "L", body: {}, limit: 10, fetchImpl: server.fetchImpl, budget });
  now += 30_000;
  await assert.rejects(
    searchAndFetch({ league: "L", body: {}, limit: 10, fetchImpl: server.fetchImpl, budget }),
    (err) => err.stage === "trade" && /wait 30 s/.test(err.message)
  );
  assert.equal(server.urls.length, 2);
});

test("own searches echoed back in the state header are not counted twice", async () => {
  let now = 1_000_000;
  let searches = 0;
  const budget = createBudget(memoryStorage(), () => now);
  const fetchImpl = async (url) => {
    const isSearch = url.includes("/search/");
    if (isSearch) searches++;
    const headers = isSearch
      ? { "X-Rate-Limit-Ip": "5:10:60,15:60:300,30:300:1800,600:21600:3600", "X-Rate-Limit-Ip-State": `${searches}:10:0,${searches}:60:0,${searches}:300:0,${searches}:21600:0` }
      : { "X-Rate-Limit-Ip": "12:4:10,16:12:300,50:300:300,1000:21600:1800", "X-Rate-Limit-Ip-State": `${searches}:4:0,${searches}:12:0,${searches}:300:0,${searches}:21600:0` };
    return new Response(JSON.stringify(isSearch ? { id: "q", total: 1, result: ["a"] } : { result: [] }), { headers });
  };
  for (let i = 0; i < 5; i++) {
    await searchAndFetch({ league: "L", body: {}, limit: 10, fetchImpl, budget });
    now += 1000;
  }
  now = 1_000_000 + 10_000;
  await searchAndFetch({ league: "L", body: {}, limit: 10, fetchImpl, budget });
  assert.equal(searches, 6);
});

test("own hits that aged out of storage do not turn into someone else's hits", async () => {
  let now = 0;
  const budget = createBudget(memoryStorage(), () => now);
  const headers = (count) => new Headers({ "X-Rate-Limit-Ip": "2:21600:3600", "X-Rate-Limit-Ip-State": `${count}:21600:0` });
  await budget.hit("search");
  now = 1000;
  await budget.record("search", headers(1));
  now = 21_000_000;
  await budget.hit("search");
  now = 21_001_000;
  await budget.record("search", headers(2));
  now = 21_600_001;
  await budget.reserve(["search"]);
});
