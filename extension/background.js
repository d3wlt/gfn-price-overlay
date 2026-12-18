import { buildQuery, buildStatIndex, buildTypeMap, buildNameMap, buildGroupMap, summarizeListings, ageText, StageError } from "./lib/item.js";
import { readTooltip, DEFAULT_MODEL } from "./lib/gemini.js";
import { loadTradeData, categoryMap, searchAndFetch, defaultLeague, createBudget } from "./lib/trade.js";
import { loadRates, estimatePrice, inDivine } from "./lib/price.js";

const VERSION = chrome.runtime.getManifest().version;
const LISTINGS_SHOWN = 10;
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

async function runCheck(jpegBase64) {
  const started = Date.now();
  const ms = {};
  await assertNotBlocked();
  await budget.reserve(["search", "fetch"]);
  const settings =await chrome.storage.local.get(["geminiKey", "model", "league", "status"]);
  if (!settings.geminiKey) {
    throw new StageError("settings", "No Gemini key. Set it in brave://extensions > GFN Price Overlay > Details > Extension options.");
  }
  const ctx = await timed(ms, "data", async () => deriveContext(await tradeCall(() => loadTradeData(chrome.storage.local))));
  const league = settings.league && ctx.leagues.includes(settings.league) ? settings.league : defaultLeague(ctx.leagues);
  const status = Object.hasOwn(STATUS_LABELS, settings.status) ? settings.status : "securable";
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

  const { body, used, explicit } = buildQuery(item, { ...ctx, status });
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
    mods: explicit ? explicit.matches.map((m) => ({ line: m.line, used: !!m.id })) : [],
    tokens: usage ? (usage.promptTokenCount || 0) + (usage.candidatesTokenCount || 0) : null,
    ms,
  };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== "price-check" || !sender.tab) return false;
  runCheck(message.jpegBase64)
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
