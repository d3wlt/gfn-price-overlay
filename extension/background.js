import { buildQuery, displayName, CONTROL_KEYS, buildStatIndex, buildTypeMap, buildNameMap, buildGroupMap, summarizeListings, ageText, StageError } from "./lib/item.js";
import { readTooltip, DEFAULT_MODEL, chosenModel } from "./lib/gemini.js";
import { loadTradeData, categoryMap, searchAndFetch, defaultLeague, createBudget } from "./lib/trade.js";
import { cacheKey, createSearchCache } from "./lib/cache.js";
import { loadRates, estimatePrice, inDivine } from "./lib/price.js";

const VERSION = chrome.runtime.getManifest().version;
const LISTINGS_SHOWN = 10;
const TRADE_SEARCH_PAGE = "https://www.pathofexile.com/trade2/search/poe2/";
const STATUS_LABELS = { securable: "instant buyout", available: "instant buyout or online", any: "any status" };
const budget = createBudget(chrome.storage.session);
const searchCache = createSearchCache(chrome.storage.session);
let derived = null;

function deriveContext(data) {
  if (derived && derived.savedAt === data.savedAt) return derived;
  derived = {
    savedAt: data.savedAt,
    stats: buildStatIndex(data.stats),
    types: buildTypeMap(data.items, data.static),
    names: buildNameMap(data.items),
    groups: buildGroupMap(data.items),
    categories: categoryMap(data.filters),
    leagues: data.leagues.result.map((l) => l.id),
  };
  return derived;
}

async function assertNotBlocked() {
  const { blockedUntil = 0 } = await chrome.storage.session.get("blockedUntil");
  if (Date.now() < blockedUntil) {
    throw new StageError("trade", "trade API limit, wait " + Math.ceil((blockedUntil - Date.now()) / 1000) + " s", 429);
  }
}

async function tradeCall(call) {
  await assertNotBlocked();
  try {
    return await call();
  } catch (err) {
    if (err.retryAfter) await chrome.storage.session.set({ blockedUntil: Date.now() + err.retryAfter * 1000 });
    throw err;
  }
}

async function timed(ms, name, fn) {
  const started = Date.now();
  try {
    return await fn();
  } finally {
    ms[name] = Date.now() - started;
  }
}

async function prepare() {
  await assertNotBlocked();
  await budget.reserve(["search", "fetch"]);
  return chrome.storage.local.get(["geminiKey", "model", "league", "status"]);
}

async function tradeContext(settings, ms) {
  const ctx = await timed(ms, "data", async () => deriveContext(await tradeCall(() => loadTradeData(chrome.storage.local))));
  const league = settings.league && ctx.leagues.includes(settings.league) ? settings.league : defaultLeague(ctx.leagues);
  const status = Object.hasOwn(STATUS_LABELS, settings.status) ? settings.status : "securable";
  return { ctx, league, status };
}

function itemSummary(item, ctx) {
  return { name: displayName(item.name, ctx.names), base: displayName(item.base_type, ctx.types), rarity: item.rarity, corrupted: !!item.corrupted };
}

function queryView({ controls, scope, corrupted }) {
  return {
    controls: controls.map(({ key, label, on, value }) => ({ key, label, on, value })),
    scope,
    corrupted,
  };
}

function modRows(mods) {
  return mods.map(({ line, matched, used: on, kind, bound }) => ({ line, matched, used: on, kind, bound }));
}

async function tradeResult({ league, body }) {
  const key = cacheKey(league, body);
  const cached = await searchCache.get(key);
  if (cached) return { ...cached, ms: {}, cached: true };
  const result = await tradeCall(() => searchAndFetch({ league, body, limit: LISTINGS_SHOWN, budget }));
  const stored = {
    total: result.total,
    listings: result.listings ? summarizeListings(result.listings, LISTINGS_SHOWN) : [],
    ms: result.ms,
  };
  await searchCache.set(key, stored);
  return { ...stored, cached: false };
}

async function search({ item, ctx, league, status, rates, edits, options, userSearch, ms, started, tokens }) {
  const query = buildQuery(item, { ...ctx, status }, edits, options);
  const { body, used, mods, deferred } = query;
  if (deferred && !userSearch) {
    ms.total = Date.now() - started;
    return {
      item: itemSummary(item, ctx),
      league,
      used: [...used, STATUS_LABELS[status]],
      pending: true,
      total: 0,
      listings: [],
      estimate: null,
      mods: modRows(mods),
      ...queryView(query),
      tokens,
      ms,
    };
  }
  const result = await tradeResult({ league, body });
  Object.assign(ms, result.ms);
  const ratesNow = await timed(ms, "rates", () => rates);
  const now = Date.now();
  const listings = result.listings.map((l) => ({ ...l, age: ageText(l.indexed, now) }));
  const estimate = estimatePrice(listings, ratesNow, result.total);
  if (estimate && estimate.mode === "converted") {
    const perUnit = estimate.unit === "divine" ? 1 : ratesNow.exaltedPerDivine;
    for (const l of listings) {
      const divine = inDivine(l.amount, l.currency, ratesNow);
      l.converted = divine === null ? null : divine * perUnit;
    }
    listings.sort((a, b) => (Number.isFinite(a.converted) ? a.converted : Infinity) - (Number.isFinite(b.converted) ? b.converted : Infinity));
  }
  ms.total = now - started;
  return {
    item: itemSummary(item, ctx),
    league,
    used: [...used, STATUS_LABELS[status]],
    pending: false,
    cached: result.cached,
    total: result.total,
    listings,
    estimate,
    mods: modRows(mods),
    ...queryView(query),
    tokens,
    ms,
  };
}

async function runCheck(jpegBase64) {
  const started = Date.now();
  const ms = {};
  const settings = await prepare();
  if (!settings.geminiKey) {
    throw new StageError("settings", "No Gemini key. Set it in brave://extensions > GFN Price Overlay > Details > Extension options.");
  }
  const { ctx, league, status } = await tradeContext(settings, ms);
  const rates = loadRates({ league, storage: chrome.storage.local });
  const { item, usage } = await timed(ms, "gemini", () =>
    readTooltip({
      apiKey: settings.geminiKey,
      model: chosenModel(settings.model) || DEFAULT_MODEL,
      jpegBase64,
      categoryIds: [...ctx.categories.keys()],
    })
  );
  if (!item.found) throw new StageError("gemini", "no item tooltip found in the frame");
  const checkId = crypto.randomUUID();
  await chrome.storage.session.set({ lastItem: { checkId, item } });
  const tokens = usage ? (usage.promptTokenCount || 0) + (usage.candidatesTokenCount || 0) : null;
  return { ...(await search({ item, ctx, league, status, rates, edits: null, options: null, userSearch: false, ms, started, tokens })), checkId };
}

function cleanEdits(edits) {
  if (!Array.isArray(edits)) return null;
  return edits.slice(0, 40).map((e) => ({
    on: !!(e && e.on === true),
    bound: e && Number.isFinite(e.bound) ? e.bound : null,
  }));
}

function cleanOptions(options) {
  if (!options || typeof options !== "object") return null;
  const controls = {};
  for (const key of CONTROL_KEYS) {
    const c = options.controls && options.controls[key];
    if (c) controls[key] = { on: c.on === true, value: Number.isFinite(c.value) ? c.value : null };
  }
  return {
    scope: options.scope === "exact" || options.scope === "category" ? options.scope : undefined,
    notCorrupted: typeof options.notCorrupted === "boolean" ? options.notCorrupted : undefined,
    controls,
  };
}

async function lastItemFor(checkId) {
  const { lastItem } = await chrome.storage.session.get("lastItem");
  if (!lastItem || lastItem.checkId !== checkId) {
    throw new StageError("edit", "This is no longer the last item read. Price-check it again, then edit.");
  }
  return lastItem;
}
async function runEdited(checkId, edits, options) {
  const started = Date.now();
  const ms = {};
  const lastItem = await lastItemFor(checkId);
  await assertNotBlocked();
  const settings = await chrome.storage.local.get(["league", "status"]);
  const { ctx, league, status } = await tradeContext(settings, ms);
  const rates = loadRates({ league, storage: chrome.storage.local });
  const result = await search({ item: lastItem.item, ctx, league, status, rates, edits: cleanEdits(edits), options: cleanOptions(options), userSearch: true, ms, started, tokens: null });
  return { ...result, checkId };
}

async function openTrade(checkId, edits, options, tab) {
  const lastItem = await lastItemFor(checkId);
  const settings = await chrome.storage.local.get(["league", "status"]);
  const { ctx, league, status } = await tradeContext(settings, {});
  const { body } = buildQuery(lastItem.item, { ...ctx, status }, cleanEdits(edits), cleanOptions(options));
  const url = TRADE_SEARCH_PAGE + encodeURIComponent(league) + "?q=" + encodeURIComponent(JSON.stringify(body));
  const other = (await chrome.windows.getAll({ windowTypes: ["normal"] })).find((w) => w.id !== tab.windowId && w.state !== "minimized" && w.incognito === tab.incognito);
  if (other) {
    await chrome.tabs.create({ url, active: true, windowId: other.id });
    return { url, place: "window" };
  }
  await chrome.tabs.create({ url, active: false, windowId: tab.windowId, index: tab.index + 1, openerTabId: tab.id });
  return { url, place: "tab" };
}
const HANDLERS = {
  "price-check": (message) => runCheck(message.jpegBase64),
  "search-again": (message) => runEdited(message.checkId, message.edits, message.options),
  "open-trade": (message, sender) => openTrade(message.checkId, message.edits, message.options, sender.tab),
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = message && sender.tab && Object.hasOwn(HANDLERS, message.type) && HANDLERS[message.type];
  if (!handler) return false;
  handler(message, sender)
    .then((result) => sendResponse({ ok: true, version: VERSION, result }))
    .catch((err) =>
      sendResponse({
        ok: false,
        version: VERSION,
        stage: err.stage || "extension",
        status: err.status || null,
        message: String(err.message || err).slice(0, 240),
      })
    );
  return true;
});
