import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildQuery, buildStatIndex, buildTypeMap, buildNameMap, buildGroupMap, matchLine, summarizeListings, ageText } from "../extension/lib/item.js";
import { parseGeminiPayload, chosenModel } from "../extension/lib/gemini.js";
import { categoryMap, defaultLeague, loadTradeData, searchAndFetch } from "../extension/lib/trade.js";

const fixture = (name) => JSON.parse(readFileSync(new URL("./fixtures/" + name, import.meta.url)));
const ctx = {
  stats: buildStatIndex(fixture("stats.json")),
  types: buildTypeMap(fixture("items.json"), fixture("static.json")),
  names: buildNameMap(fixture("items.json")),
  groups: buildGroupMap(fixture("items.json")),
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
  assert.equal(group.type, "and");
  assert.equal(group.value, undefined);
  assert.deepEqual(group.filters, [
    { id: "explicit.stat_210067635", value: { min: 19 } },
    { id: "explicit.stat_1368271171", value: { min: 12 } },
    { id: "explicit.stat_1509134228", value: { min: 136 } },
    { id: "explicit.stat_709508406", value: { min: 65 } },
    { id: "explicit.stat_9187492", value: { min: 3.4 } },
    { id: "explicit.stat_1940865751", value: { min: 24 } },
  ]);
  assert.deepEqual(used, ["Two-Handed Sword", "all 6 mods at 85%+ of yours", "not corrupted"]);
  assert.deepEqual(body.sort, { price: "asc" });
});

test("amulet implicit in its own section is left out, so its life regen is searched once at the explicit roll", () => {
  const pendant = parseGeminiPayload(fixture("gemini-corpse-pendant.json"));
  const { body, used } = buildQuery(pendant, ctx);
  const regen = matchLine("3.4 Life Regeneration per second", ctx.stats.get("explicit")).id;
  const filters = body.query.stats.flatMap((g) => g.filters);
  assert.deepEqual(filters.filter((f) => f.id === regen), [{ id: regen, value: { min: 2.8 } }]);
  assert.deepEqual(used.slice(0, 2), ["Amulet", "all 6 mods at 85%+ of yours"]);
});

test("a saved former default model counts as no choice, so the current default is used", () => {
  assert.equal(chosenModel("gemini-3.5-flash-lite"), "");
  assert.equal(chosenModel(undefined), "");
  assert.equal(chosenModel("gemini-4-hydrogen"), "gemini-4-hydrogen");
});

test("reduced and less lines match the increased and more stat with a negative value", () => {
  const m = matchLine("10% reduced Attack Speed", ctx.stats.get("explicit"));
  assert.equal(m.id, "explicit.stat_681332047");
  assert.equal(m.value, -10);
});

test("negative values get no minimum", () => {
  const item = { rarity: "magic", name: "x", base_type: "Holy Longsword", category: "", sections: [["10% reduced Attack Speed"]] };
  const { body } = buildQuery(item, ctx);
  assert.deepEqual(body.query.stats[0], { type: "and", filters: [{ id: "explicit.stat_210067635" }] });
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

const explicitIndex = ctx.stats.get("explicit");
const rare = (category, lines, extra = {}) => ({ rarity: "rare", name: "x", base_type: "Holy Longsword", category, sections: [lines], ...extra });

test("literal numbers in trade text pick the candidate and stay out of the value", () => {
  const speed = matchLine("12% increased Attack Speed per 20 Dexterity", explicitIndex);
  assert.equal(speed.id, "explicit.stat_720908147");
  assert.equal(speed.value, 12);
  const spirit = matchLine("+30 to Spirit while you have at least 200 Strength", explicitIndex);
  assert.equal(spirit.id, "explicit.stat_3044685077");
  assert.equal(spirit.value, 30);
  const life = matchLine("1% increased Spell Damage per 100 Maximum Life", explicitIndex);
  assert.equal(life.id, "explicit.stat_3491815140");
  assert.equal(life.value, 1);
  assert.equal(matchLine("12% increased Attack Speed per 15 Dexterity", explicitIndex).id, null);
});

test("local stat wins on weapons and armour, the global one stays on jewellery", () => {
  assert.equal(matchLine("23% increased Attack Speed", explicitIndex, true).id, "explicit.stat_210067635");
  assert.equal(matchLine("23% increased Attack Speed", explicitIndex, false).id, "explicit.stat_681332047");
  const weapon = buildQuery(rare("weapon.twosword", ["23% increased Attack Speed"]), ctx);
  assert.equal(weapon.body.query.stats[0].filters[0].id, "explicit.stat_210067635");
  const ring = buildQuery(rare("accessory.ring", ["23% increased Attack Speed"]), ctx);
  assert.equal(ring.body.query.stats[0].filters[0].id, "explicit.stat_681332047");
  const anyWeapon = buildQuery(rare("weapon", ["23% increased Attack Speed"]), ctx);
  assert.equal(anyWeapon.body.query.stats[0].filters[0].id, "explicit.stat_210067635");
});

test("same-text duplicate stats become their own count-1 group", () => {
  const { body, used } = buildQuery(rare("accessory.ring", ["+30 to Spirit", "+85 to maximum Life"]), ctx);
  assert.deepEqual(body.query.stats, [
    { type: "and", filters: [{ id: "explicit.stat_3299347043", value: { min: 72 } }] },
    {
      type: "count",
      value: { min: 1 },
      filters: [
        { id: "explicit.stat_3981240776", value: { min: 25 } },
        { id: "explicit.stat_2704225257", value: { min: 25 } },
      ],
    },
  ]);
  assert.ok(used.includes("all 2 mods at 85%+ of yours"));
});

test("every picked mod is required: single-id mods in one and group, same-text duplicates in their own count-1 group", () => {
  const lines = ["+30 to Spirit", "+85 to maximum Life", "+30 to Strength", "+30 to Dexterity"];
  const { body, used } = buildQuery(rare("accessory.ring", lines), ctx);
  assert.equal(body.query.stats.length, 2);
  assert.equal(body.query.stats[0].type, "and");
  assert.equal(body.query.stats[0].filters.length, 3);
  assert.deepEqual(body.query.stats[1].value, { min: 1 });
  assert.ok(used.includes("all 4 mods at 85%+ of yours"));
});

test("lower-is-better stats get a max bound, higher-is-better a min", () => {
  const filterFor = (line) => buildQuery(rare("accessory.ring", [line]), ctx).body.query.stats[0].filters[0];
  assert.deepEqual(filterFor("20% increased Attribute Requirements"), { id: "explicit.stat_3639275092", value: { max: 23 } });
  assert.deepEqual(filterFor("20% reduced Attribute Requirements"), { id: "explicit.stat_3639275092", value: { max: -17 } });
  assert.deepEqual(filterFor("6% increased Attribute Requirements"), { id: "explicit.stat_3639275092", value: { max: 6.9 } });
  assert.deepEqual(filterFor("+85 to maximum Life"), { id: "explicit.stat_3299347043", value: { min: 72 } });
});

test("listings collapse per account and rare, magic, normal and unique items must not be corrupted", () => {
  const rareRead = buildQuery(rare("weapon.twosword", ["23% increased Attack Speed"], { corrupted: false }), ctx);
  assert.deepEqual(rareRead.body.query.filters.trade_filters, { filters: { collapse: { option: "true" } } });
  assert.deepEqual(rareRead.body.query.filters.misc_filters, { filters: { corrupted: { option: "false" } } });
  assert.ok(rareRead.used.includes("not corrupted"));
  assert.equal(rareRead.body.query.status.option, "securable");
  const unique = buildQuery({ rarity: "unique", name: "Headhunter", base_type: "Heavy Belt", sections: [] }, ctx);
  assert.deepEqual(unique.body.query.filters.misc_filters.filters, { corrupted: { option: "false" } });
  const normal = buildQuery({ rarity: "normal", name: "", base_type: "Holy Longsword", sections: [] }, ctx);
  assert.deepEqual(normal.body.query.filters.misc_filters.filters, { corrupted: { option: "false" } });
  const corrupted = buildQuery(rare("weapon.twosword", ["23% increased Attack Speed"], { corrupted: true }), ctx);
  assert.equal(corrupted.body.query.filters.misc_filters, undefined);
  assert.equal(corrupted.body.query.filters.trade_filters.filters.collapse.option, "true");
  const currency = buildQuery({ rarity: "currency", name: "", base_type: "Chaos Orb", sections: [] }, ctx);
  assert.deepEqual(currency.body.query.filters, { trade_filters: { filters: { collapse: { option: "true" } } } });
  assert.equal(buildQuery({ rarity: "currency", name: "", base_type: "Chaos Orb", sections: [] }, { ...ctx, status: "available" }).body.query.status.option, "available");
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

test("each matched mod comes back with its default bound so the panel can show and edit it", () => {
  const { mods } = buildQuery(rare("accessory.ring", ["+85 to maximum Life", "20% increased Attribute Requirements", "Some unknown line"]), ctx);
  assert.deepEqual(
    mods.map(({ line, matched, used, kind, bound }) => ({ line, matched, used, kind, bound })),
    [
      { line: "+85 to maximum Life", matched: true, used: true, kind: "min", bound: 72 },
      { line: "20% increased Attribute Requirements", matched: true, used: true, kind: "max", bound: 23 },
      { line: "Some unknown line", matched: false, used: false, kind: undefined, bound: undefined },
    ]
  );
});

test("edited searches require every picked mod at the user's bound and skip the ones turned off", () => {
  const lines = ["+30 to Spirit", "+85 to maximum Life", "+30 to Strength", "+30 to Dexterity"];
  const edits = [{ on: true, bound: null }, { on: false, bound: 72 }, { on: true, bound: 40 }, { on: true, bound: 20 }];
  const { body, used, mods } = buildQuery(rare("accessory.ring", lines), ctx, edits);
  assert.deepEqual(body.query.stats[0], {
    type: "and",
    filters: [
      { id: "explicit.stat_4080418644", value: { min: 40 } },
      { id: "explicit.stat_3261801346", value: { min: 20 } },
    ],
  });
  assert.deepEqual(body.query.stats[1].filters.map((f) => f.value), [undefined, undefined]);
  assert.equal(mods[1].used, false);
  assert.ok(used.includes("3 mods you picked, all required"));
});

test("turning every mod off searches the category without stat filters", () => {
  const { body, used } = buildQuery(rare("accessory.ring", ["+85 to maximum Life"]), ctx, [{ on: false, bound: 72 }]);
  assert.equal(body.query.stats, undefined);
  assert.equal(body.query.filters.type_filters.filters.category.option, "accessory.ring");
  assert.ok(used.includes("no mods, base type only"));
});

test("two or more elemental resistances search the trade site's total instead, all-elemental counting three times", () => {
  const lines = ["+85 to maximum Life", "+30% to Fire Resistance", "+20% to Cold Resistance", "+10% to all Elemental Resistances", "+15% to Chaos Resistance"];
  const { body, mods, used } = buildQuery(rare("accessory.ring", lines), ctx);
  assert.deepEqual(mods.map((m) => m.used), [true, false, false, false, true, true]);
  assert.deepEqual(mods[5], { line: "+80% total Elemental Resistance", matched: true, used: true, ids: ["pseudo.pseudo_total_elemental_resistance"], kind: "min", bound: 68 });
  assert.deepEqual(body.query.stats[0].filters, [
    { id: "explicit.stat_3299347043", value: { min: 72 } },
    { id: "explicit.stat_2923486259", value: { min: 12 } },
    { id: "pseudo.pseudo_total_elemental_resistance", value: { min: 68 } },
  ]);
  assert.ok(used.includes("all 3 mods at 85%+ of yours"));
});

test("a single elemental resistance stays a normal mod with no total row", () => {
  const { mods } = buildQuery(rare("accessory.ring", ["+85 to maximum Life", "+30% to Fire Resistance"]), ctx);
  assert.equal(mods.length, 2);
  assert.deepEqual(mods.map((m) => m.used), [true, true]);
});

test("in edit mode the total can be turned off and the single resistances searched instead", () => {
  const lines = ["+30% to Fire Resistance", "+20% to Fire and Cold Resistances"];
  const { mods: defaults } = buildQuery(rare("accessory.ring", lines), ctx);
  assert.equal(defaults[2].line, "+70% total Elemental Resistance");
  const edits = [{ on: true, bound: 25 }, { on: true, bound: null }, { on: false, bound: 59 }];
  const { body, used } = buildQuery(rare("accessory.ring", lines), ctx, edits);
  assert.deepEqual(body.query.stats[0], {
    type: "and",
    filters: [{ id: "explicit.stat_3372524247", value: { min: 25 } }, { id: "explicit.stat_2915988346" }],
  });
  assert.ok(used.includes("2 mods you picked, all required"));
});

test("negative elemental resistances that sum to zero or less get no total row", () => {
  const { mods } = buildQuery(rare("accessory.ring", ["+85 to maximum Life", "-20% to Fire Resistance", "-10% to Cold Resistance"]), ctx);
  assert.equal(mods.length, 3);
  assert.deepEqual(mods.map((m) => m.used), [true, true, true]);
});
