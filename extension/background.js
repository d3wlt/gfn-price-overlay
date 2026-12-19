import { buildQuery, buildStatIndex, buildTypeMap, buildNameMap, buildGroupMap, summarizeListings, ageText, StageError } from "./lib/item.js";
import { readTooltip, DEFAULT_MODEL, FORMER_DEFAULT_MODELS } from "./lib/gemini.js";
import { loadTradeData, categoryMap, searchAndFetch, defaultLeague, createBudget } from "./lib/trade.js";
import { loadRates, estimatePrice, inDivine } from "./lib/price.js";

const VERSION = chrome.runtime.getManifest().version;
const LISTINGS_SHOWN = 10;
const TRADE_SEARCH_PAGE = "https://www.pathofexile.com/trade2/search/poe2/";
const STATUS_LABELS = { securable: "instant buyout", available: "instant buyout or online", any: "any status" };
const budget = createBudget(chrome.storage.session);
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

async function search({ item, ctx, league, status, rates, edits, ms, started, tokens }) {
  const { body, used, mods } = buildQuery(item, { ...ctx, status }, edits);
  const result = await tradeCall(() => searchAndFetch({ league, body, limit: LISTINGS_SHOWN, budget }));
  Object.assign(ms, result.ms);
  const ratesNow = await timed(ms, "rates", () => rates);
  const now = Date.now();
  const listings = result.listings
    ? summarizeListings(result.listings, LISTINGS_SHOWN).map((l) => ({ ...l, age: ageText(l.indexed, now) }))
    : [];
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
    item: { name: item.name, base: item.base_type, rarity: item.rarity, corrupted: !!item.corrupted },
    league,
    used: [...used, STATUS_LABELS[status]],
    total: result.total,
    listings,
    estimate,
    mods: mods.map(({ line, matched, used: on, kind, bound }) => ({ line, matched, used: on, kind, bound })),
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
      model: settings.model || DEFAULT_MODEL,
      jpegBase64,
      categoryIds: [...ctx.categories.keys()],
    })
  );
  if (!item.found) throw new StageError("gemini", "no item tooltip found in the frame");
  const checkId = crypto.randomUUID();
  await chrome.storage.session.set({ lastItem: { checkId, item } });
  const tokens = usage ? (usage.promptTokenCount || 0) + (usage.candidatesTokenCount || 0) : null;
  return { ...(await search({ item, ctx, league, status, rates, edits: null, ms, started, tokens })), checkId };
}

function cleanEdits(edits) {
  if (!Array.isArray(edits)) return null;
  return edits.slice(0, 40).map((e) => ({
    on: !!(e && e.on === true),
    bound: e && Number.isFinite(e.bound) ? e.bound : null,
  }));
}

async function lastItemFor(checkId) {
  const { lastItem } = await chrome.storage.session.get("lastItem");
  if (!lastItem || lastItem.checkId !== checkId) {
    throw new StageError("edit", "This is no longer the last item read. Price-check it again, then edit.");
  }
  return lastItem;
}
async function runEdited(checkId, edits) {
  const started = Date.now();
  const ms = {};
  const lastItem = await lastItemFor(checkId);
  const settings = await prepare();
  const { ctx, league, status } = await tradeContext(settings, ms);
  const rates = loadRates({ league, storage: chrome.storage.local });
  const result = await search({ item: lastItem.item, ctx, league, status, rates, edits: cleanEdits(edits), ms, started, tokens: null });
  return { ...result, checkId };
}

async function openTrade(checkId, edits, tab) {
  const lastItem = await lastItemFor(checkId);
  const settings = await chrome.storage.local.get(["league", "status"]);
  const { ctx, league, status } = await tradeContext(settings, {});
  const { body } = buildQuery(lastItem.item, { ...ctx, status }, cleanEdits(edits));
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
  "search-again": (message) => runEdited(message.checkId, message.edits),
  "open-trade": (message, sender) => openTrade(message.checkId, message.edits, sender.tab),
};

chrome.runtime.onInstalled.addListener(async () => {
  const { model } = await chrome.storage.local.get("model");
  if (FORMER_DEFAULT_MODELS.includes(model)) await chrome.storage.local.remove("model");
});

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
