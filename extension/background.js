import { buildQuery, buildStatIndex, buildTypeMap, buildNameMap, summarizeListings, ageText, StageError } from "./lib/item.js";
import { readTooltip, DEFAULT_MODEL } from "./lib/gemini.js";
import { loadTradeData, categoryMap, searchAndFetch, defaultLeague } from "./lib/trade.js";

const VERSION = chrome.runtime.getManifest().version;
const LISTINGS_SHOWN = 8;
let derived = null;

function deriveContext(data) {
  if (derived && derived.savedAt === data.savedAt) return derived;
  derived = {
    savedAt: data.savedAt,
    stats: buildStatIndex(data.stats),
    types: buildTypeMap(data.items, data.static),
    names: buildNameMap(data.items),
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

async function runCheck(jpegBase64) {
  const started = Date.now();
  await assertNotBlocked();
  const settings = await chrome.storage.local.get(["geminiKey", "model", "league"]);
  if (!settings.geminiKey) {
    throw new StageError("settings", "No Gemini key. Set it in brave://extensions > GFN Price Overlay > Details > Extension options.");
  }
  const data = await tradeCall(() => loadTradeData(chrome.storage.local));
  const ctx = deriveContext(data);
  const league = settings.league && ctx.leagues.includes(settings.league) ? settings.league : defaultLeague(ctx.leagues);

  const { item, usage } = await readTooltip({
    apiKey: settings.geminiKey,
    model: settings.model || DEFAULT_MODEL,
    jpegBase64,
    categoryIds: [...ctx.categories.keys()],
  });
  if (!item.found) throw new StageError("gemini", "no item tooltip found in the frame");

  const { body, used, explicit } = buildQuery(item, ctx);
  const result = await tradeCall(() => searchAndFetch({ league, body, limit: LISTINGS_SHOWN }));
  const now = Date.now();
  return {
    item: { name: item.name, base: item.base_type, rarity: item.rarity, corrupted: !!item.corrupted },
    league,
    used,
    total: result.total,
    listings: result.listings
      ? summarizeListings(result.listings, LISTINGS_SHOWN).map((l) => ({ ...l, age: ageText(l.indexed, now) }))
      : [],
    mods: explicit ? explicit.matches.map((m) => ({ line: m.line, used: !!m.id })) : [],
    tokens: usage ? (usage.promptTokenCount || 0) + (usage.candidatesTokenCount || 0) : null,
    ms: now - started,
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
