const CACHE_KEY = "ninjaRates";
const FRESH_MS = 60 * 60 * 1000;
const STALE_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10000;
const MAX_DROPPED = 2;
const SAMPLE_SIZE = 5;

const isPositive = (n) => typeof n === "number" && Number.isFinite(n) && n > 0;

export function parseRates(ninjaJson) {
  const divinePer = new Map([["divine", 1]]);
  const lines = Array.isArray(ninjaJson?.lines) ? ninjaJson.lines : [];
  const primary = typeof ninjaJson?.core?.primary === "string" ? ninjaJson.core.primary : "divine";
  const primaryPerDivine =
    primary === "divine" ? 1 : lines.find((line) => line?.id === "divine" && isPositive(line.primaryValue))?.primaryValue;
  if (!primaryPerDivine) return { divinePer, exaltedPerDivine: null };
  if (primary !== "divine") divinePer.set(primary, 1 / primaryPerDivine);
  for (const line of lines) {
    if (typeof line?.id === "string" && line.id !== "divine" && isPositive(line.primaryValue)) {
      divinePer.set(line.id, line.primaryValue / primaryPerDivine);
    }
  }
  const coreExalted = ninjaJson?.core?.rates?.exalted;
  if (!divinePer.has("exalted") && isPositive(coreExalted)) divinePer.set("exalted", 1 / (coreExalted * primaryPerDivine));
  const exalted = divinePer.get("exalted");
  return { divinePer, exaltedPerDivine: exalted ? 1 / exalted : null };
}

function ratesFromStored(stored) {
  const entries = Object.entries(stored.divinePer ?? {}).filter(([id, v]) => id && isPositive(v));
  const divinePer = new Map(entries);
  divinePer.set("divine", 1);
  return {
    divinePer,
    exaltedPerDivine: isPositive(stored.exaltedPerDivine) ? stored.exaltedPerDivine : null,
  };
}

async function readCache(storage, league) {
  try {
    const got = await storage.get(CACHE_KEY);
    const stored = got?.[CACHE_KEY];
    if (!stored || stored.league !== league || !Number.isFinite(stored.savedAt)) return null;
    return stored;
  } catch {
    return null;
  }
}

async function fetchRates(league, fetchImpl) {
  const url =
    "https://poe.ninja/poe2/api/economy/exchange/current/overview?league=" +
    encodeURIComponent(league) +
    "&type=Currency";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { credentials: "omit", signal: controller.signal });
    if (!res.ok) return null;
    const rates = parseRates(await res.json());
    return rates.divinePer.size > 1 ? rates : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function loadRates({ league, storage, fetchImpl = fetch, now = Date.now() }) {
  const cached = await readCache(storage, league);
  const age = cached ? now - cached.savedAt : Infinity;
  if (cached && age >= 0 && age < FRESH_MS) return ratesFromStored(cached);

  const fresh = await fetchRates(league, fetchImpl);
  if (fresh) {
    try {
      await storage.set({
        [CACHE_KEY]: {
          league,
          savedAt: now,
          divinePer: Object.fromEntries(fresh.divinePer),
          exaltedPerDivine: fresh.exaltedPerDivine,
        },
      });
    } catch {}
    return fresh;
  }
  if (cached && age >= 0 && age < STALE_MS) return ratesFromStored(cached);
  return null;
}

export function inDivine(amount, currency, rates) {
  if (!isPositive(amount) || !rates?.divinePer) return null;
  const per = rates.divinePer.get(currency);
  return isPositive(per) ? amount * per : null;
}

function median(sorted) {
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function summarize(values, total) {
  const sorted = [...values].sort((a, b) => a - b);
  let dropped = 0;
  while (
    dropped < MAX_DROPPED &&
    sorted.length >= 4 &&
    sorted[0] < 0.5 * median(sorted.slice(1, 4))
  ) {
    sorted.shift();
    dropped++;
  }
  const sample = sorted.slice(0, SAMPLE_SIZE);
  const low = sample[0];
  const high = sample[sample.length - 1];
  const spread = high / low;
  let reliability = "medium";
  if (sample.length === SAMPLE_SIZE && spread <= 2 && total >= 10) reliability = "high";
  else if (sample.length <= 2 || spread > 4) reliability = "low";
  return { value: median(sample), low, high, sampleSize: sample.length, dropped, reliability };
}

export function estimatePrice(listings, rates, total) {
  if (!Array.isArray(listings) || listings.length === 0) return null;
  const first = listings[0];

  const divineValues = listings.map((l) => inDivine(l.amount, l.currency, rates));
  if (divineValues.every((v) => v !== null)) {
    const s = summarize(divineValues, total);
    if (s.value >= 1 || !isPositive(rates.exaltedPerDivine)) {
      return { mode: "converted", ...s, unit: "divine" };
    }
    const k = rates.exaltedPerDivine;
    return { mode: "converted", ...s, value: s.value * k, low: s.low * k, high: s.high * k, unit: "exalted" };
  }

  const sameCurrency = listings.every((l) => l.currency === first.currency);
  if (sameCurrency && listings.every((l) => isPositive(l.amount))) {
    const s = summarize(listings.map((l) => l.amount), total);
    return { mode: "same-currency", ...s, unit: first.currency };
  }

  return { mode: "cheapest", value: first.amount, unit: first.currency };
}
