import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildQuery, buildStatIndex, buildTypeMap, buildNameMap, matchLine, summarizeListings, ageText } from "../extension/lib/item.js";
import { parseGeminiPayload } from "../extension/lib/gemini.js";
import { categoryMap, defaultLeague, loadTradeData, searchAndFetch } from "../extension/lib/trade.js";

const fixture = (name) => JSON.parse(readFileSync(new URL("./fixtures/" + name, import.meta.url)));
const ctx = {
  stats: buildStatIndex(fixture("stats.json")),
  types: buildTypeMap(fixture("items.json"), fixture("static.json")),
  names: buildNameMap(fixture("items.json")),
  categories: categoryMap(fixture("filters.json")),
};
const spiritFang = parseGeminiPayload(fixture("gemini-spirit-fang.json"));

test("rare weapon from the real Gemini read searches its explicit mods only, not the rune", () => {
  const { body, used, explicit } = buildQuery(spiritFang, ctx);
  assert.equal(explicit.index, spiritFang.sections.length - 1);
  assert.deepEqual(body.query.filters.type_filters.filters, {
    rarity: { option: "nonunique" },
    category: { option: "weapon.twosword" },
  });
  const group = body.query.stats[0];
  assert.equal(group.type, "count");
  assert.deepEqual(group.value, { min: 5 });
  assert.deepEqual(group.filters, [
    { id: "explicit.stat_681332047", value: { min: 19 } },
    { id: "explicit.stat_1368271171", value: { min: 12 } },
    { id: "explicit.stat_1509134228", value: { min: 136 } },
    { id: "explicit.stat_709508406", value: { min: 65 } },
    { id: "explicit.stat_9187492", value: { min: 3.4 } },
    { id: "explicit.stat_1940865751", value: { min: 24 } },
  ]);
  assert.deepEqual(used, ["Two-Handed Sword", "5 of 6 mods at 85%+ of yours"]);
  assert.deepEqual(body.sort, { price: "asc" });
});

test("reduced and less lines match the increased and more stat with a negative value", () => {
  const m = matchLine("10% reduced Attack Speed", ctx.stats.get("explicit"));
  assert.equal(m.id, "explicit.stat_681332047");
  assert.equal(m.value, -10);
});

test("negative values get no minimum", () => {
  const item = { rarity: "magic", name: "x", base_type: "Holy Longsword", category: "", sections: [["10% reduced Attack Speed"]] };
  const { body } = buildQuery(item, ctx);
  assert.deepEqual(body.query.stats[0], { type: "and", filters: [{ id: "explicit.stat_681332047" }] });
  assert.equal(body.query.type, "Holy Longsword");
});

test("a line with a plus sign matches a trade stat written with +#", () => {
  const m = matchLine("Bonded: Storm Skills have +2 to Limit", ctx.stats.get("rune"));
  assert.equal(m.id, "rune.stat_3286003349");
  assert.equal(m.value, 2);
  assert.equal(matchLine("+85 to maximum Life", ctx.stats.get("explicit")).id, "explicit.stat_3299347043");
});

test("base type and name are sent in the trade site's own casing", () => {
  const read = buildQuery({ rarity: "normal", name: "", base_type: "HOLY LONGSWORD", sections: [] }, ctx);
  assert.equal(read.body.query.type, "Holy Longsword");
  const unique = buildQuery({ rarity: "unique", name: "HEADHUNTER", base_type: "heavy belt", sections: [] }, ctx);
  assert.equal(unique.body.query.name, "Headhunter");
  assert.equal(unique.body.query.type, "Heavy Belt");
});

test("a unique name read as the base type is never sent as a type", () => {
  const { body } = buildQuery({ rarity: "unique", name: "Headhunter", base_type: "Headhunter", sections: [] }, ctx);
  assert.equal(body.query.name, "Headhunter");
  assert.equal(body.query.type, undefined);
});

test("unique searches by name and known base", () => {
  const { body } = buildQuery({ rarity: "unique", name: "Some Unique", base_type: "Holy Longsword", sections: [] }, ctx);
  assert.equal(body.query.name, "Some Unique");
  assert.equal(body.query.type, "Holy Longsword");
  assert.equal(body.query.stats, undefined);
});

test("currency searches by type and an unknown item fails at the match stage", () => {
  assert.equal(buildQuery({ rarity: "currency", name: "", base_type: "Chaos Orb", sections: [] }, ctx).body.query.type, "Chaos Orb");
  assert.throws(
    () => buildQuery({ rarity: "normal", name: "", base_type: "Not A Real Base", sections: [] }, ctx),
    (err) => err.stage === "match" && /Not A Real Base/.test(err.message)
  );
});

test("league default skips Standard, Hardcore and HC leagues", () => {
  assert.equal(defaultLeague(fixture("leagues.json").result.map((l) => l.id)), "Conquerors of Wraeclast");
});

test("listings keep price and age, and age reads in minutes, hours or days", () => {
  const now = Date.parse("2026-12-18T17:00:00Z");
  const listings = summarizeListings(
    { result: [{ listing: { price: { amount: 15, currency: "chaos" }, indexed: "2026-12-18T16:30:00Z" } }, null, { listing: {} }] },
    8
  );
  assert.deepEqual(listings, [{ amount: 15, currency: "chaos", indexed: "2026-12-18T16:30:00Z" }]);
  assert.equal(ageText("2026-12-18T16:30:00Z", now), "30m");
  assert.equal(ageText("2026-12-18T12:00:00Z", now), "5h");
  assert.equal(ageText("2026-12-10T17:00:00Z", now), "8d");
});

test("trade data is fetched once and reused from storage until it is 12 h old", async () => {
  const store = {};
  const storage = { get: async (k) => ({ [k]: store[k] }), set: async (o) => Object.assign(store, o) };
  let calls = 0;
  const fakeFetch = async () => {
    calls++;
    return new Response(JSON.stringify({ result: [] }), { status: 200 });
  };
  await loadTradeData(storage, fakeFetch, 1000);
  await loadTradeData(storage, fakeFetch, 1000 + 11 * 3600e3);
  assert.equal(calls, 5);
  await loadTradeData(storage, fakeFetch, 1000 + 13 * 3600e3);
  assert.equal(calls, 10);
});

test("a 429 from the trade search stops with the wait time and no fetch call", async () => {
  const urls = [];
  const fakeFetch = async (url) => {
    urls.push(url);
    return new Response("{}", { status: 429, headers: { "Retry-After": "42" } });
  };
  await assert.rejects(searchAndFetch({ league: "L", body: {}, limit: 8, fetchImpl: fakeFetch }), (err) => {
    return err.status === 429 && err.retryAfter === 42 && err.stage === "trade search";
  });
  assert.equal(urls.length, 1);
});
