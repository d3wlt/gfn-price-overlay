import { StageError } from "./item.js";

const API = "https://www.pathofexile.com/api/trade2";
const DATA_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const TIMEOUT_MS = 15000;

async function tradeFetch(fetchImpl, url, init, stage) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await tradeRequest(fetchImpl, url, { ...init, credentials: "omit", signal: controller.signal }, stage);
  } catch (err) {
    if (err instanceof StageError) throw err;
    if (err.name === "AbortError") throw new StageError(stage, "no answer in " + TIMEOUT_MS / 1000 + " s");
    throw new StageError(stage, String(err.message || err));
  } finally {
    clearTimeout(timer);
  }
}

async function tradeRequest(fetchImpl, url, init, stage) {
  const response = await fetchImpl(url, init);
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

export async function searchAndFetch({ league, body, limit, fetchImpl = fetch }) {
  const search = await tradeFetch(
    fetchImpl,
    API + "/search/poe2/" + encodeURIComponent(league),
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    "trade search"
  );
  const ids = (search.result || []).slice(0, limit);
  if (ids.length === 0) return { total: search.total || 0, listings: null };
  const fetched = await tradeFetch(
    fetchImpl,
    API + "/fetch/" + ids.join(",") + "?query=" + encodeURIComponent(search.id),
    {},
    "trade fetch"
  );
  return { total: search.total || 0, listings: fetched };
}
