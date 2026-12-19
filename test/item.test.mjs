import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildQuery, displayName, buildStatIndex, buildTypeMap, buildNameMap, buildGroupMap, matchLine, summarizeListings, ageText } from "../extension/lib/item.js";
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

test("a saved former default model counts as no choice, so the current default is used", () => {
  assert.equal(chosenModel("gemini-3.5-flash-lite"), "");
  assert.equal(chosenModel(undefined), "");
  assert.equal(chosenModel("gemini-4-hydrogen"), "gemini-4-hydrogen");
});

test("names read in capitals are shown in the trade site's casing, or in title case when the site does not know them", () => {
  assert.equal(displayName("HOLY LONGSWORD", ctx.types), "Holy Longsword");
  assert.equal(displayName("SPIRIT FANG", ctx.names), "Spirit Fang");
  assert.equal(displayName("GLOWING CRIMSON AMULET OF THE FOX", ctx.names), "Glowing Crimson Amulet of the Fox");
  assert.equal(displayName("Corpse Pendant", ctx.names), "Corpse Pendant");
});

test("reduced and less lines match the increased and more stat with a negative value", () => {
  const m = matchLine("10% reduced Attack Speed", ctx.stats.get("explicit"));
  assert.equal(m.id, "explicit.stat_681332047");
  assert.equal(m.value, -10);
});

test("negative values get no minimum", () => {
  const item = { rarity: "magic", name: "x", base_type: "Holy Longsword", category: "", sections: [["10% reduced Attack Speed"]] };
  const { body } = buildQuery(item, ctx, allOn(item));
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
const allOn = (item) => buildQuery(item, ctx).mods.map((m) => ({ on: true, bound: m.bound === undefined ? null : m.bound }));
const flat = (query) => (query.body.query.stats || []).flatMap((g) => g.filters);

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
  const weapon = buildQuery(rare("weapon.twosword", ["23% increased Attack Speed"]), ctx, allOn(rare("weapon.twosword", ["23% increased Attack Speed"])));
  assert.equal(weapon.body.query.stats[0].filters[0].id, "explicit.stat_210067635");
  const ring = buildQuery(rare("accessory.ring", ["23% increased Attack Speed"]), ctx, allOn(rare("accessory.ring", ["23% increased Attack Speed"])));
  assert.equal(ring.body.query.stats[0].filters[0].id, "explicit.stat_681332047");
  const anyWeapon = buildQuery(rare("weapon", ["23% increased Attack Speed"]), ctx, allOn(rare("weapon", ["23% increased Attack Speed"])));
  assert.equal(anyWeapon.body.query.stats[0].filters[0].id, "explicit.stat_210067635");
});

test("listings collapse per account and rare, magic, normal and unique items must not be corrupted", () => {
  const rareRead = buildQuery(rare("weapon.twosword", ["23% increased Attack Speed"], { corrupted: false }), ctx);
  assert.deepEqual(rareRead.body.query.filters.trade_filters, { filters: { collapse: { option: "true" } } });
  assert.deepEqual(rareRead.body.query.filters.misc_filters.filters, {
    corrupted: { option: "false" },
    mirrored: { option: "false" },
    sanctified: { option: "false" },
  });
  assert.ok(rareRead.used.includes("not corrupted"));
  assert.equal(rareRead.body.query.status.option, "securable");
  const unique = buildQuery({ rarity: "unique", name: "Headhunter", base_type: "Heavy Belt", sections: [] }, ctx);
  assert.deepEqual(unique.body.query.filters.misc_filters.filters, { corrupted: { option: "false" } });
  const normal = buildQuery({ rarity: "normal", name: "", base_type: "Holy Longsword", sections: [] }, ctx);
  assert.deepEqual(normal.body.query.filters.misc_filters.filters, {
    corrupted: { option: "false" },
    mirrored: { option: "false" },
    sanctified: { option: "false" },
  });
  const corrupted = buildQuery(rare("weapon.twosword", ["23% increased Attack Speed"], { corrupted: true }), ctx);
  assert.deepEqual(corrupted.body.query.filters.misc_filters.filters, { mirrored: { option: "false" } });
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

test("Spirit Fang: F9 defers the search, and the default query is the weapon DPS rows only, no explicit mods", () => {
  const { body, used, explicit, mods, deferred } = buildQuery(spiritFang, ctx);
  assert.equal(deferred, true);
  assert.equal(explicit.index, spiritFang.sections.length - 1);
  assert.equal(body.query.stats, undefined);
  assert.deepEqual(body.query.filters, {
    trade_filters: { filters: { collapse: { option: "true" } } },
    equipment_filters: { filters: { dps: { min: 767 }, pdps: { min: 661 } } },
    type_filters: { filters: { rarity: { option: "nonunique" }, category: { option: "weapon.twosword" } } },
    misc_filters: { filters: { corrupted: { option: "false" }, mirrored: { option: "false" }, sanctified: { option: "false" } } },
  });
  assert.deepEqual(used, ["Two-Handed Sword", "2 filters on, all required", "not corrupted", "not mirrored", "not sanctified"]);
  assert.deepEqual(
    mods.map((m) => [m.line, m.used]),
    [
      ["Total DPS: 853", true],
      ["Physical DPS: 735", true],
      ["23% increased Attack Speed", false],
      ["Gain 15 Mana per Enemy Killed", false],
      ["+4 to Level of All Melee Skills", false],
    ]
  );
});

test("Spirit Fang: turning the explicit mods on searches them at 90%, local attack speed first", () => {
  const edits = buildQuery(spiritFang, ctx).mods.map((m, i) => ({ on: i >= 2, bound: m.bound }));
  const query = buildQuery(spiritFang, ctx, edits);
  assert.deepEqual(query.body.query.stats, [
    {
      type: "and",
      filters: [
        { id: "explicit.stat_210067635", value: { min: 20 } },
        { id: matchLine("Gain 15 Mana per Enemy Killed", explicitIndex).id, value: { min: 13 } },
        { id: "explicit.stat_9187492", value: { min: 3.6 } },
      ],
    },
  ]);
  assert.equal(query.body.query.filters.equipment_filters, undefined);
  assert.deepEqual(query.used.slice(0, 2), ["Two-Handed Sword", "3 filters on, all required"]);
});

test("Corpse Pendant: nothing is on by default, so the query is the category with the listing filters", () => {
  const pendant = parseGeminiPayload(fixture("gemini-corpse-pendant.json"));
  const { body, used, mods, deferred } = buildQuery(pendant, ctx);
  assert.equal(deferred, true);
  assert.equal(body.query.stats, undefined);
  assert.deepEqual(body.query.filters, {
    trade_filters: { filters: { collapse: { option: "true" } } },
    type_filters: { filters: { rarity: { option: "nonunique" }, category: { option: "accessory.amulet" } } },
    misc_filters: { filters: { corrupted: { option: "false" }, mirrored: { option: "false" }, sanctified: { option: "false" } } },
  });
  assert.equal(mods.length, 6);
  assert.ok(mods.every((m) => !m.used));
  assert.deepEqual(used.slice(0, 2), ["Amulet", "no filters, category only"]);
});

test("Corpse Pendant: the implicit in its own section stays out of the list, so life regen is one row at the explicit roll", () => {
  const pendant = parseGeminiPayload(fixture("gemini-corpse-pendant.json"));
  const regen = matchLine("3.4 Life Regeneration per second", explicitIndex).id;
  const query = buildQuery(pendant, ctx, allOn(pendant));
  assert.deepEqual(flat(query).filter((f) => f.id === regen), [{ id: regen, value: { min: 3 } }]);
});

test("rare and magic items with a known category defer the search, everything else searches at once", () => {
  const defers = (item) => buildQuery(item, ctx).deferred;
  assert.equal(defers(rare("accessory.ring", ["+85 to maximum Life"])), true);
  assert.equal(defers({ ...rare("accessory.ring", ["+85 to maximum Life"]), rarity: "magic" }), true);
  assert.equal(defers(rare("flask.charm", ["+85 to maximum Life"])), false);
  assert.equal(defers(rare("", ["+85 to maximum Life"])), false);
  assert.equal(defers(rare("accessory.ring", ["Some unknown line"], { base_type: "Chaos Orb" })), false);
  assert.equal(defers({ rarity: "unique", name: "Headhunter", base_type: "Heavy Belt", sections: [] }), false);
  assert.equal(defers({ rarity: "currency", name: "", base_type: "Chaos Orb", sections: [] }), false);
});

test("mods come back off with their 90% bound so the panel can show and edit them", () => {
  const { mods } = buildQuery(rare("accessory.ring", ["+85 to maximum Mana", "20% increased Attribute Requirements", "Some unknown line"]), ctx);
  assert.deepEqual(
    mods.map(({ line, matched, used, kind, bound }) => ({ line, matched, used, kind, bound })),
    [
      { line: "+85 to maximum Mana", matched: true, used: false, kind: "min", bound: 76 },
      { line: "20% increased Attribute Requirements", matched: true, used: false, kind: "max", bound: 22 },
      { line: "Some unknown line", matched: false, used: false, kind: undefined, bound: undefined },
    ]
  );
});

test("lower-is-better stats get a max at 110%, higher-is-better a min at 90%", () => {
  const filterFor = (line) => {
    const item = rare("accessory.ring", [line]);
    return flat(buildQuery(item, ctx, allOn(item)))[0];
  };
  assert.deepEqual(filterFor("20% increased Attribute Requirements"), { id: "explicit.stat_3639275092", value: { max: 22 } });
  assert.deepEqual(filterFor("20% reduced Attribute Requirements"), { id: "explicit.stat_3639275092", value: { max: -18 } });
  assert.deepEqual(filterFor("6% increased Attribute Requirements"), { id: "explicit.stat_3639275092", value: { max: 6.6 } });
  assert.deepEqual(filterFor("+85 to maximum Mana"), { id: matchLine("+85 to maximum Mana", explicitIndex).id, value: { min: 76 } });
});

test("same-text duplicate stats become their own count-1 group once switched on", () => {
  const item = rare("accessory.ring", ["+30 to Spirit", "+85 to maximum Mana"]);
  const { body, used } = buildQuery(item, ctx, allOn(item));
  assert.deepEqual(body.query.stats, [
    { type: "and", filters: [{ id: matchLine("+85 to maximum Mana", explicitIndex).id, value: { min: 76 } }] },
    {
      type: "count",
      value: { min: 1 },
      filters: [
        { id: "explicit.stat_3981240776", value: { min: 27 } },
        { id: "explicit.stat_2704225257", value: { min: 27 } },
      ],
    },
  ]);
  assert.ok(used.includes("2 filters on, all required"));
});

test("elemental resistance pseudo is on for one or more lines, all-elemental counting three times, covered lines leave the list", () => {
  const lines = ["+85 to maximum Mana", "+30% to Fire Resistance", "+20% to Cold Resistance", "+10% to all Elemental Resistances"];
  const { mods, body } = buildQuery(rare("accessory.ring", lines), ctx);
  assert.deepEqual(mods.map((m) => [m.line, m.used]), [["+80% total Elemental Resistance", true], ["+85 to maximum Mana", false]]);
  assert.deepEqual(body.query.stats, [{ type: "and", filters: [{ id: "pseudo.pseudo_total_elemental_resistance", value: { min: 72 } }] }]);
  const single = buildQuery(rare("accessory.ring", ["+30% to Fire Resistance"]), ctx);
  assert.deepEqual(single.mods.map((m) => [m.line, m.used]), [["+30% total Elemental Resistance", true]]);
});

test("a negative elemental total gets no row and its lines stay in the list", () => {
  const { mods } = buildQuery(rare("accessory.ring", ["+85 to maximum Mana", "-20% to Fire Resistance", "-10% to Cold Resistance"]), ctx);
  assert.equal(mods.length, 3);
  assert.ok(mods.every((m) => !m.used));
});

test("chaos resistance pseudo is on, and a chaos line that only a rune can give is not searched", () => {
  const withChaos = buildQuery(rare("accessory.ring", ["+15% to Chaos Resistance", "+20% to Fire and Chaos Resistances"]), ctx);
  assert.deepEqual(withChaos.mods.map((m) => [m.line, m.used]), [["+20% total Elemental Resistance", true], ["+35% total Chaos Resistance", true]]);
  const boots = { ...rare("armour.boots", []), sections: [["Quality: +0%", "Armour: 100"], ["+10% to Chaos Resistance"], ["+85 to maximum Mana", "+60 to maximum Life"]] };
  const lines = buildQuery(boots, ctx).mods.map((m) => m.line);
  assert.ok(!lines.some((line) => /Chaos Resistance/.test(line)));
  assert.ok(lines.includes("+60 total maximum Life"));
});

test("implicit and rune sections feed the elemental total and are never filters of their own", () => {
  const ring = { ...rare("accessory.ring", []), sections: [["Ring"], ["+20% to Fire Resistance"], ["+30% to Cold Resistance", "+85 to maximum Mana"]] };
  assert.deepEqual(buildQuery(ring, ctx).mods.map((m) => [m.line, m.used]), [["+50% total Elemental Resistance", true], ["+85 to maximum Mana", false]]);
});

test("movement speed is on from an explicit line and off when an implicit is its only source", () => {
  const explicit = buildQuery(rare("armour.boots", ["30% increased Movement Speed", "+85 to maximum Mana"]), ctx);
  assert.deepEqual(explicit.mods[0], { line: "30% increased Movement Speed", matched: true, used: true, ids: ["pseudo.pseudo_increased_movement_speed"], kind: "min", bound: 27 });
  const implicit = { ...rare("accessory.ring", []), sections: [["Ring"], ["30% increased Movement Speed"], ["+85 to maximum Mana"]] };
  assert.deepEqual(buildQuery(implicit, ctx).mods.map((m) => [m.line, m.used]), [["30% increased Movement Speed", false], ["+85 to maximum Mana", false]]);
});

test("edits switch rows on and change bounds by position, and turning everything off drops every filter", () => {
  const item = rare("accessory.ring", ["+30% to Fire Resistance", "+85 to maximum Mana", "+30 to Spirit"]);
  const rows = buildQuery(item, ctx).mods;
  assert.equal(rows.length, 3);
  const edits = [{ on: false, bound: 27 }, { on: true, bound: 50 }, { on: false, bound: null }];
  const edited = buildQuery(item, ctx, edits);
  assert.deepEqual(flat(edited), [{ id: matchLine("+85 to maximum Mana", explicitIndex).id, value: { min: 50 } }]);
  assert.ok(edited.used.includes("1 filter on, all required"));
  const off = buildQuery(item, ctx, rows.map(() => ({ on: false, bound: null })));
  assert.equal(off.body.query.stats, undefined);
  assert.ok(off.used.includes("no filters, category only"));
});

const weapon = (category, sectionZero, extra = {}) => ({
  rarity: "rare",
  name: "x",
  base_type: "Holy Longsword",
  category,
  sections: [sectionZero, ["23% increased Attack Speed"]],
  ...extra,
});

test("weapon DPS rows follow the elemental and physical share, and quality scales physical to 20%", () => {
  const rows = (item) => buildQuery(item, ctx).mods.filter((m) => /DPS/.test(m.line)).map((m) => [m.line, m.used]);
  const physical = ["Quality: +0%", "Physical Damage: 100-200", "Attacks per Second: 1.00"];
  assert.deepEqual(rows(weapon("weapon.twosword", physical)), [["Physical DPS: 180", true]]);
  assert.deepEqual(rows(weapon("weapon.twosword", [...physical, "Fire Damage: 10-20"])), [["Total DPS: 195", true], ["Physical DPS: 180", true]]);
  assert.deepEqual(rows(weapon("weapon.twosword", [...physical, "Fire Damage: 10-20"], { corrupted: true })), [["Total DPS: 165", true], ["Physical DPS: 150", true]]);
  const elemental = ["Quality: +20%", "Physical Damage: 10-20", "Fire Damage: 100-200", "Attacks per Second: 1.00"];
  assert.deepEqual(rows(weapon("weapon.twosword", elemental)), [["Total DPS: 165", true], ["Elemental DPS: 150", true]]);
  assert.deepEqual(rows(weapon("weapon.wand", [...physical, "Fire Damage: 10-20"])), [["Total DPS: 195", true], ["Physical DPS: 180", false]]);
});

test("weapon damage mods covered by a DPS row leave the list, and the DPS bounds are 90%", () => {
  const item = weapon("weapon.twosword", ["Quality: +20%", "Physical Damage: 100-200", "Fire Damage: 10-20", "Attacks per Second: 1.00"]);
  item.sections[1] = ["161% increased Physical Damage", "Adds 22 to 36 Physical Damage", "Adds 63 to 90 Fire Damage", "23% increased Attack Speed"];
  const query = buildQuery(item, ctx);
  assert.deepEqual(query.mods.map((m) => m.line), ["Total DPS: 165", "Physical DPS: 150", "23% increased Attack Speed"]);
  assert.deepEqual(query.body.query.filters.equipment_filters.filters, { dps: { min: 148 }, pdps: { min: 135 } });
});

test("armour rows for armour, evasion and energy shield are on and cover their mods", () => {
  const item = {
    rarity: "rare",
    name: "x",
    base_type: "Holy Longsword",
    category: "armour.chest",
    sections: [["Quality: +0%", "Armour: 100", "Evasion Rating: 50"], ["+85 to maximum Mana", "+30 to maximum Energy Shield"]],
  };
  const query = buildQuery(item, ctx);
  assert.deepEqual(query.mods.map((m) => [m.line, m.used]), [["Armour: 120", true], ["Evasion Rating: 60", true], ["+85 to maximum Mana", false]]);
  assert.deepEqual(query.body.query.filters.equipment_filters.filters, { ar: { min: 108 }, ev: { min: 54 } });
});

test("a mirrored or sanctified tooltip drops that listing filter", () => {
  const mirrored = buildQuery(rare("accessory.ring", ["+85 to maximum Mana"], { sections: [["+85 to maximum Mana"], ["Mirrored"]] }), ctx);
  assert.equal(mirrored.body.query.filters.misc_filters.filters.mirrored, undefined);
  assert.deepEqual(mirrored.body.query.filters.misc_filters.filters.sanctified, { option: "false" });
  const sanctified = buildQuery(rare("accessory.ring", ["+85 to maximum Mana"], { sections: [["+85 to maximum Mana"], ["Sanctified"]] }), ctx);
  assert.equal(sanctified.body.query.filters.misc_filters.filters.sanctified, undefined);
});

test("gems filter on level from 19, quality from 16 and three or more sockets", () => {
  const gem = (lines) => buildQuery({ rarity: "gem", name: "", base_type: "Fireball", category: "gem.activegem", sections: [lines] }, ctx);
  const high = gem(["Level: 20", "Quality: +20%", "Sockets: S S S"]);
  assert.deepEqual(high.body.query.filters.misc_filters.filters.gem_level, { min: 20 });
  assert.deepEqual(high.body.query.filters.misc_filters.filters.gem_sockets, { min: 3 });
  assert.deepEqual(high.body.query.filters.type_filters.filters.quality, { min: 20 });
  assert.deepEqual(high.used.slice(1, 4), ["level 20+", "sockets 3+", "quality 20+"]);
  const low = gem(["Level: 18", "Quality: +15%", "Sockets: S S"]);
  assert.deepEqual(Object.keys(low.body.query.filters), ["trade_filters"]);
});

test("a socket count written as a number is read as that number", () => {
  const gem = buildQuery({ rarity: "gem", name: "", base_type: "Fireball", category: "gem.activegem", sections: [["Level: 20", "Sockets: 4"]] }, ctx);
  assert.deepEqual(gem.body.query.filters.misc_filters.filters.gem_sockets, { min: 4 });
});

test("strength feeds total life but stays a selectable mod, since there is no attribute total row", () => {
  const q = buildQuery(rare("armour.chest", ["+85 to maximum Life", "+30 to Strength", "+20 to all Attributes"]), ctx);
  const life = q.mods.find((m) => /total maximum Life/.test(m.line));
  assert.ok(life && life.used);
  assert.ok(life.line.startsWith("+185 "));
  for (const line of ["+30 to Strength", "+20 to all Attributes"]) {
    const row = q.mods.find((m) => m.line === line);
    assert.ok(row && row.matched && !row.used, line);
  }
  assert.equal(q.mods.find((m) => m.line === "+85 to maximum Life"), undefined);
});

test("charm quality filters from 10", () => {
  const charm = (quality) => buildQuery({ rarity: "magic", name: "x", base_type: "Stone Charm", category: "flask.charm", sections: [["Quality: +" + quality + "%"]] }, ctx);
  assert.deepEqual(charm(12).body.query.filters.type_filters.filters.quality, { min: 12 });
  assert.equal(charm(8).body.query.filters.type_filters, undefined);
});

test("item filter controls come from what was read, with EE2 defaults, and feed the query when on", () => {
  const ring = rare("accessory.ring", ["+85 to maximum Mana"], { item_level: 82, rune_sockets: 2, corrupted: false });
  const q = buildQuery(ring, ctx);
  assert.deepEqual(q.controls.map(({ key, on, value }) => ({ key, on, value })), [
    { key: "runes", on: false, value: 2 },
    { key: "ilvl", on: false, value: 82 },
  ]);
  assert.equal(q.body.query.filters.type_filters.filters.ilvl, undefined);
  const on = buildQuery(ring, ctx, null, { controls: { ilvl: { on: true, value: 80 }, runes: { on: true, value: 2 } } });
  assert.deepEqual(on.body.query.filters.type_filters.filters.ilvl, { min: 80 });
  assert.deepEqual(on.body.query.filters.equipment_filters.filters.rune_sockets, { min: 2 });
  assert.ok(on.used.includes("2 filters on, all required"));
  const corrupted = buildQuery({ ...ring, corrupted: true }, ctx);
  assert.equal(corrupted.controls[0].on, false, "the socket count is read from the item picture, not the tooltip text, so it is never on by itself");
});

test("quality control is on for gems from 16, charms from 10 and other gear above 20, never for a rare", () => {
  const quality = (item) => buildQuery(item, ctx).controls.find((c) => c.key === "quality");
  assert.equal(quality({ rarity: "gem", base_type: "Fireball", category: "gem.activegem", sections: [["Quality: +15%"]] }).on, false);
  assert.equal(quality({ rarity: "gem", base_type: "Fireball", category: "gem.activegem", sections: [["Quality: +16%"]] }).on, true);
  assert.equal(quality(rare("accessory.ring", ["+85 to maximum Mana", "Quality: +25%"])).on, false);
  assert.equal(quality({ ...rare("accessory.ring", ["+85 to maximum Mana"]), rarity: "magic", sections: [["Quality: +25%"], ["+85 to maximum Mana"]] }).on, true);
  assert.equal(quality({ ...rare("accessory.ring", ["+85 to maximum Mana"]), rarity: "magic", sections: [["Quality: +20%"], ["+85 to maximum Mana"]] }).on, false);
});

test("the name bar switches the search scope and the corrupted state", () => {
  const ring = rare("accessory.ring", ["+85 to maximum Mana"], { base_type: "Holy Longsword" });
  const relaxed = buildQuery(ring, ctx);
  assert.deepEqual(relaxed.scope, { available: true, exact: false, exactLabel: "Holy Longsword", categoryLabel: "Ring" });
  const exact = buildQuery(ring, ctx, null, { scope: "exact" });
  assert.equal(exact.body.query.type, "Holy Longsword");
  assert.equal(exact.body.query.filters.type_filters.filters.category, undefined);
  assert.equal(exact.body.query.filters.type_filters.filters.rarity.option, "nonunique");
  const unique = { rarity: "unique", name: "Headhunter", base_type: "Heavy Belt", category: "accessory.belt", sections: [] };
  assert.equal(buildQuery(unique, ctx).scope.exact, true);
  const loose = buildQuery(unique, ctx, null, { scope: "category" });
  assert.equal(loose.body.query.name, undefined);
  assert.deepEqual(loose.body.query.filters.type_filters.filters, { category: { option: "accessory.belt" }, rarity: { option: "unique" } });
  const any = buildQuery(ring, ctx, null, { notCorrupted: false });
  assert.equal(any.body.query.filters.misc_filters.filters.corrupted, undefined);
  assert.deepEqual(any.corrupted, { available: true, not: false });
  const notCorrupted = buildQuery({ ...ring, corrupted: true }, ctx, null, { notCorrupted: true });
  assert.deepEqual(notCorrupted.body.query.filters.misc_filters.filters.corrupted, { option: "false" });
  assert.equal(buildQuery({ rarity: "currency", name: "", base_type: "Chaos Orb", sections: [] }, ctx).corrupted.available, false);
});
