import { StageError } from "./item.js";

const API = "https://www.pathofexile.com/api/trade2";
const DATA_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const TIMEOUT_MS = 15000;
const DEFAULT_RULES = {
  search: [[5, 10], [15, 60], [30, 300], [600, 21600]],
  fetch: [[12, 4], [16, 12], [50, 300], [1000, 21600]],
};

async function tradeFetch(fetchImpl, url, init, stage, onHeaders) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await tradeRequest(fetchImpl, url, { ...init, credentials: "omit", signal: controller.signal }, stage, onHeaders);
  } catch (err) {
    if (err instanceof StageError) throw err;
    if (err.name === "AbortError") throw new StageError(stage, "no answer in " + TIMEOUT_MS / 1000 + " s");
    throw new StageError(stage, String(err.message || err));
  } finally {
    clearTimeout(timer);
  }
}

async function tradeRequest(fetchImpl, url, init, stage, onHeaders) {
  const response = await fetchImpl(url, init);
  if (onHeaders) await onHeaders(response.headers);
  if (response.status === 429) {
    const header = Number(response.headers.get("Retry-After"));
    const wait = header > 0 ? header : 60;
    const error = new StageError(stage, "trade API limit, wait " + wait + " s", 429);
    error.retryAfter = wait;
    throw error;
  }
  const payload = await response.json().catch((err) => {
    if (err.name === "AbortError") throw err;
    return null;
  });
  if (!response.ok) {
    const detail = payload && payload.error && payload.error.message ? payload.error.message : "request failed";
    throw new StageError(stage, String(detail).slice(0, 160), response.status);
  }
  if (!payload) throw new StageError(stage, "answer was not JSON", response.status);
  return payload;
}

export async function loadTradeData(storage, fetchImpl = fetch, now = Date.now()) {
  const cached = (await storage.get("tradeData")).tradeData;
  if (cached && now - cached.savedAt < DATA_MAX_AGE_MS) return cached;
  const names = ["stats", "items", "static", "filters", "leagues"];
  const parts = await Promise.all(names.map((n) => tradeFetch(fetchImpl, API + "/data/" + n, {}, "trade data")));
  const data = { savedAt: now };
  names.forEach((n, i) => (data[n] = parts[i]));
  await storage.set({ tradeData: data });
  return data;
}

export function defaultLeague(leagues) {
  return leagues.find((id) => !/^(standard|hardcore)$/i.test(id) && !/\b(hc|ssf)\b/i.test(id)) || leagues[0];
}

export function categoryMap(filtersJson) {
  const map = new Map();
  for (const group of filtersJson.result) {
    for (const filter of group.filters) {
      if (filter.id !== "category") continue;
      for (const option of filter.option.options) if (option.id) map.set(option.id, option.text);
    }
  }
  return map;
}

function parseTriples(text) {
  return String(text || "")
    .split(",")
    .map((part) => part.split(":").map(Number))
    .filter((t) => t.length >= 2 && t.every(Number.isFinite));
}

export function readRateHeaders(headers, now) {
  const rules = parseTriples(headers.get("X-Rate-Limit-Ip")).map(([max, period]) => [max, period]);
  const state = parseTriples(headers.get("X-Rate-Limit-Ip-State"));
  if (rules.length === 0 || state.length !== rules.length) return null;
  return { rules, counts: state.map(([count]) => count), at: now };
}

export function waitSeconds(entry, now) {
  let waitMs = 0;
  entry.rules.forEach(([max, period], i) => {
    const windowMs = period * 1000;
    const expiries = entry.hits.filter((t) => now - t < windowMs).map((t) => t + windowMs);
    const server = entry.server;
    if (server && server.external && now - server.at < windowMs) {
      for (let k = 0; k < server.external[i]; k++) expiries.push(server.at + windowMs);
    }
    if (expiries.length < max) return;
    expiries.sort((a, b) => a - b);
    waitMs = Math.max(waitMs, expiries[expiries.length - max] - now);
  });
  return Math.ceil(waitMs / 1000);
}

export function createBudget(storage, clock = () => Date.now()) {
  const KEY = "tradeBudget";
  const longest = (rules) => Math.max(...rules.map(([, period]) => period)) * 1000;

  async function load() {
    const saved = (await storage.get(KEY))[KEY] || {};
    const state = {};
    for (const kind of Object.keys(DEFAULT_RULES)) {
      const entry = saved[kind] || {};
      const rules = entry.server ? entry.server.rules : DEFAULT_RULES[kind];
      state[kind] = {
        rules,
        hits: (entry.hits || []).filter((t) => clock() - t < longest(rules)),
        server: entry.server || null,
      };
    }
    return state;
  }

  return {
    async reserve(kinds) {
      const state = await load();
      const now = clock();
      const wait = Math.max(...kinds.map((kind) => waitSeconds(state[kind], now)));
      if (wait > 0) throw new StageError("trade", "staying under the trade site limit, wait " + wait + " s");
    },
    async hit(kind) {
      const state = await load();
      state[kind].hits.push(clock());
      await storage.set({ [KEY]: state });
    },
    async record(kind, headers) {
      const server = readRateHeaders(headers, clock());
      if (!server) return;
      const state = await load();
      const hits = state[kind].hits;
      server.external = server.rules.map(([, period], i) =>
        Math.max(0, server.counts[i] - hits.filter((t) => server.at - t < period * 1000).length)
      );
      state[kind].server = server;
      state[kind].rules = server.rules;
      await storage.set({ [KEY]: state });
    },
  };
}

export async function searchAndFetch({ league, body, limit, fetchImpl = fetch, budget = null }) {
  if (budget) await budget.reserve(["search", "fetch"]);
  const record = (kind) => (budget ? (headers) => budget.record(kind, headers) : null);
  const ms = {};
  let started = Date.now();
  if (budget) await budget.hit("search");
  const search = await tradeFetch(
    fetchImpl,
    API + "/search/poe2/" + encodeURIComponent(league),
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    "trade search",
    record("search")
  );
  ms.search = Date.now() - started;
  const ids = (search.result || []).slice(0, limit);
  if (ids.length === 0) return { total: search.total || 0, listings: null, ms };
  started = Date.now();
  if (budget) await budget.hit("fetch");
  const fetched = await tradeFetch(
    fetchImpl,
    API + "/fetch/" + ids.join(",") + "?query=" + encodeURIComponent(search.id),
    {},
    "trade fetch",
    record("fetch")
  );
  ms.fetch = Date.now() - started;
  return { total: search.total || 0, listings: fetched, ms };
}
