import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseRates, loadRates, estimatePrice, inDivine } from "../extension/lib/price.js";

const ninja = JSON.parse(readFileSync(new URL("./fixtures/ninja-currency.json", import.meta.url)));
const rates = parseRates(ninja);
const ex = (amount) => ({ amount, currency: "exalted" });
const div = (amount) => ({ amount, currency: "divine" });

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    get: async (key) => (key in data ? { [key]: data[key] } : {}),
    set: async (obj) => Object.assign(data, obj),
  };
}

const okFetch = (calls) => async (url, opts) => {
  calls.push({ url, opts });
  return { ok: true, json: async () => ninja };
};
const failingFetch = async () => {
  throw new Error("offline");
};

test("parseRates derives exalted per divine from the ninja lines", () => {
  assert.equal(rates.divinePer.get("divine"), 1);
  assert.ok(Math.abs(rates.exaltedPerDivine - ninja.core.rates.exalted) < 1);
});

test("mixed exalted and divine listings convert to a divine median", () => {
  const listings = [div(2), ex(540), div(2.2), div(2.4), ex(700)];
  const r = estimatePrice(listings, rates, 40);
  assert.equal(r.mode, "converted");
  assert.equal(r.unit, "divine");
  assert.equal(r.sampleSize, 5);
  assert.ok(r.value > 2 && r.value < 2.7);
  assert.ok(r.low <= r.value && r.value <= r.high);
});

test("a cheap outlier is dropped before the median", () => {
  const r = estimatePrice([ex(1), div(2), div(2.1), div(2.2), div(2.3)], rates, 20);
  assert.equal(r.dropped, 1);
  assert.equal(r.sampleSize, 4);
  assert.ok(r.low >= 2);
});

test("a real cluster of cheap listings is kept even when many pricier ones follow", () => {
  const r = estimatePrice([div(0.8), div(2), div(2), div(2), div(5), div(6), div(6), div(7), div(8), div(12)], rates, 47);
  assert.equal(r.dropped, 1);
  assert.equal(r.value, 2);
});

test("a value under one divine is shown in exalted", () => {
  const r = estimatePrice([ex(20), ex(22), ex(25)], rates, 3);
  assert.equal(r.unit, "exalted");
  assert.ok(Math.abs(r.value - 22) < 0.5);
});

test("an unknown currency falls back to same-currency, then cheapest", () => {
  const same = estimatePrice(
    [{ amount: 3, currency: "mystery" }, { amount: 4, currency: "mystery" }],
    rates,
    2,
  );
  assert.deepEqual([same.mode, same.unit, same.value], ["same-currency", "mystery", 3.5]);

  const mixed = estimatePrice([{ amount: 3, currency: "mystery" }, div(1)], rates, 2);
  assert.deepEqual(mixed, { mode: "cheapest", value: 3, unit: "mystery" });
});

test("null rates fall back and empty listings give null", () => {
  assert.equal(estimatePrice([ex(5), div(1)], null, 2).mode, "cheapest");
  assert.equal(estimatePrice([ex(5), ex(6)], null, 2).mode, "same-currency");
  assert.equal(estimatePrice([], rates, 0), null);
  assert.equal(inDivine(5, "mystery", rates), null);
});

test("loadRates uses the cache within an hour and refetches after", async () => {
  const storage = memoryStorage();
  const calls = [];
  const t0 = 1_000_000_000_000;
  const first = await loadRates({ league: "Fate of the Vaal", storage, fetchImpl: okFetch(calls), now: t0 });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /league=Fate%20of%20the%20Vaal&type=Currency/);
  assert.equal(calls[0].opts.credentials, "omit");
  assert.equal(first.divinePer.get("exalted"), rates.divinePer.get("exalted"));

  const cached = await loadRates({ league: "Fate of the Vaal", storage, fetchImpl: okFetch(calls), now: t0 + 59 * 60000 });
  assert.equal(calls.length, 1);
  assert.ok(cached.divinePer instanceof Map);
  assert.equal(cached.exaltedPerDivine, first.exaltedPerDivine);

  await loadRates({ league: "Fate of the Vaal", storage, fetchImpl: okFetch(calls), now: t0 + 61 * 60000 });
  assert.equal(calls.length, 2);

  await loadRates({ league: "Other", storage, fetchImpl: okFetch(calls), now: t0 + 61 * 60000 });
  assert.equal(calls.length, 3);
});

test("loadRates falls back to a cache under 24 h, else null, and never caches a failure", async () => {
  const storage = memoryStorage();
  const t0 = 1_000_000_000_000;
  assert.equal(await loadRates({ league: "L", storage, fetchImpl: failingFetch, now: t0 }), null);
  assert.deepEqual(storage.data, {});

  const badStatus = async () => ({ ok: false, json: async () => ninja });
  const badJson = async () => ({ ok: true, json: async () => { throw new Error("bad"); } });
  const empty = async () => ({ ok: true, json: async () => ({ lines: [] }) });
  for (const f of [badStatus, badJson, empty]) {
    assert.equal(await loadRates({ league: "L", storage, fetchImpl: f, now: t0 }), null);
  }
  assert.deepEqual(storage.data, {});

  await loadRates({ league: "L", storage, fetchImpl: okFetch([]), now: t0 });
  const saved = JSON.stringify(storage.data);
  const stale = await loadRates({ league: "L", storage, fetchImpl: failingFetch, now: t0 + 23 * 3600000 });
  assert.equal(stale.divinePer.get("chaos"), rates.divinePer.get("chaos"));
  assert.equal(await loadRates({ league: "L", storage, fetchImpl: failingFetch, now: t0 + 25 * 3600000 }), null);
  assert.equal(JSON.stringify(storage.data), saved);
});

test("rates priced in chaos are rescaled to divine", () => {
  const chaosBased = parseRates({
    core: { primary: "chaos", rates: { exalted: 14.5 } },
    lines: [
      { id: "divine", primaryValue: 18.5 },
      { id: "annul", primaryValue: 3.7 },
    ],
  });
  assert.equal(chaosBased.divinePer.get("annul"), 0.2);
  assert.equal(chaosBased.divinePer.get("chaos"), 1 / 18.5);
  assert.equal(chaosBased.exaltedPerDivine, 14.5 * 18.5);
  assert.equal(inDivine(268.25, "exalted", chaosBased), 1);
});

test("rates without a divine line for a non-divine primary are empty", () => {
  const broken = parseRates({ core: { primary: "chaos", rates: { exalted: 14.5 } }, lines: [{ id: "annul", primaryValue: 3.7 }] });
  assert.equal(broken.divinePer.size, 1);
  assert.equal(broken.exaltedPerDivine, null);
});

test("the core exalted rate also converts exalted listings when the line is missing", () => {
  const noLine = parseRates({ core: { primary: "divine", rates: { exalted: 250 } }, lines: [] });
  assert.equal(inDivine(125, "exalted", noLine), 0.5);
});
