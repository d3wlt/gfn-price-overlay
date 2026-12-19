import { LOWER_IS_BETTER } from "./stat-hints.js";

const NUMBER = /[+-]?\d+(?:\.\d+)?/g;
const SOURCE_SUFFIX = /\s*\((?:implicit|rune|crafted|enchant|fractured|desecrated|augmented)\)\s*$/i;
const LOCAL_SUFFIX = /\s*\(local\)\s*$/i;
const OPPOSITES = [
  ["increased", "reduced"],
  ["more", "less"],
];

export function templateOf(line) {
  const clean = String(line).replace(SOURCE_SUFFIX, "").replace(/\s+/g, " ").trim();
  const values = (clean.match(NUMBER) || []).map(Number);
  const template = clean.replace(NUMBER, "#").replace(/[+-]#/g, "#").toLowerCase();
  return { template, values };
}

function slotsOf(text) {
  return (String(text).match(/#|[+-]?\d+(?:\.\d+)?/g) || []).map((token) => (token === "#" ? null : Number(token)));
}

export function buildStatIndex(statsJson) {
  const index = new Map();
  for (const group of statsJson.result) {
    const byTemplate = new Map();
    for (const entry of group.entries) {
      const local = LOCAL_SUFFIX.test(entry.text);
      const text = entry.text.replace(LOCAL_SUFFIX, "");
      const key = templateOf(text).template;
      if (!byTemplate.has(key)) byTemplate.set(key, []);
      byTemplate.get(key).push({ id: entry.id, text: entry.text, local, slots: slotsOf(text) });
    }
    index.set(group.id, byTemplate);
  }
  return index;
}

export function buildTypeMap(itemsJson, staticJson) {
  const types = new Map();
  const add = (text) => text && types.set(text.toLowerCase(), text);
  for (const group of itemsJson.result) for (const entry of group.entries) add(entry.type);
  for (const group of staticJson.result) for (const entry of group.entries) add(entry.text);
  return types;
}

export function buildGroupMap(itemsJson) {
  const groups = new Map();
  for (const group of itemsJson.result) {
    for (const entry of group.entries) if (entry.type) groups.set(entry.type.toLowerCase(), group.id);
  }
  return groups;
}

const SMALL_WORDS = new Set(["of", "the", "and", "to", "in", "on"]);

export function displayName(text, known) {
  const clean = String(text || "").trim();
  const exact = known && known.get(clean.toLowerCase());
  if (exact) return exact;
  if (clean !== clean.toUpperCase()) return clean;
  return clean
    .toLowerCase()
    .split(" ")
    .map((word, i) => (i > 0 && SMALL_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(" ");
}

export function buildNameMap(itemsJson) {
  const names = new Map();
  for (const group of itemsJson.result) {
    for (const entry of group.entries) if (entry.name) names.set(entry.name.toLowerCase(), entry.name);
  }
  return names;
}

function statValue(values, slots, negate) {
  const open = values.filter((_, i) => slots[i] === null);
  if (open.length === 0) return null;
  const v = open.length >= 2 ? (open[0] + open[1]) / 2 : open[0];
  return negate ? -v : v;
}

function pickCandidates(candidates, values, preferLocal) {
  let fits = candidates.filter(
    (c) => c.slots.length === values.length && c.slots.every((slot, i) => slot === null || slot === values[i])
  );
  if (fits.length === 0) return [];
  const literals = (c) => c.slots.filter((slot) => slot !== null).length;
  const most = Math.max(...fits.map(literals));
  fits = fits.filter((c) => literals(c) === most);
  const wanted = fits.filter((c) => c.local === preferLocal);
  return wanted.length > 0 ? wanted : fits;
}

function hit(line, picked, values, negate) {
  const ids = [...new Set(picked.map((c) => c.id))];
  return { line, id: ids[0], ids, text: picked[0].text, value: statValue(values, picked[0].slots, negate) };
}

export function matchLine(line, statsByTemplate, preferLocal = false) {
  const { template, values } = templateOf(line);
  const direct = pickCandidates(statsByTemplate.get(template) || [], values, preferLocal);
  if (direct.length > 0) return hit(line, direct, values, false);
  for (const [a, b] of OPPOSITES) {
    for (const [from, to] of [[a, b], [b, a]]) {
      if (!template.includes(from)) continue;
      const swapped = pickCandidates(statsByTemplate.get(template.replace(from, to)) || [], values, preferLocal);
      if (swapped.length > 0) return hit(line, swapped, values, true);
    }
  }
  return { line, id: null };
}

export function findExplicitSection(sections, explicitIndex, preferLocal = false) {
  for (let i = sections.length - 1; i >= 0; i--) {
    const matches = sections[i].map((line) => matchLine(line, explicitIndex, preferLocal));
    const hits = matches.filter((m) => m.id).length;
    if (hits > 0 && hits * 2 >= matches.length) return { index: i, matches };
  }
  return null;
}

const nineTenths = (value) => (value * 9) / 10;
const elevenTenths = (value) => (value * 11) / 10;
const roundTenth = (value) => Math.round(value * 10) / 10;

function minFor(value) {
  if (value === null || value <= 0) return null;
  const min = nineTenths(value);
  return value >= 10 ? Math.floor(min + 1e-9) : Math.floor(min * 10 + 1e-9) / 10;
}

function maxFor(value) {
  if (value === null || value === 0) return null;
  const max = value > 0 ? elevenTenths(value) : nineTenths(value);
  return Math.abs(value) >= 10 ? Math.ceil(max - 1e-9) : Math.ceil(max * 10 - 1e-9) / 10;
}

function defaultBound(id, value) {
  const lower = LOWER_IS_BETTER.has(id);
  return { kind: lower ? "max" : "min", bound: lower ? maxFor(value) : minFor(value) };
}

function filterWith(id, kind, bound) {
  return bound === null ? { id } : { id, value: { [kind]: bound } };
}

function setFilter(filters, group, id, value) {
  (filters[group] ??= { filters: {} }).filters[id] = value;
}

const keyOf = (text) => String(text).replace(LOCAL_SUFFIX, "").replace(/^\+/, "").trim().toLowerCase();
const ELEMENTS = new Set(["fire", "cold", "lightning"]);

function resistanceOf(key) {
  const m = key.match(/^#%\s+to (.+?) resistances?$/);
  if (!m) return null;
  if (m[1] === "all elemental") return { elemental: 3, chaos: false };
  const kinds = m[1].split(" and ");
  if (!kinds.every((k) => ELEMENTS.has(k) || k === "chaos")) return null;
  return { elemental: kinds.filter((k) => ELEMENTS.has(k)).length, chaos: kinds.includes("chaos") };
}

const STRENGTH_KEYS = new Set(["# to strength", "# to all attributes", "# to strength and dexterity", "# to strength and intelligence"]);

const PSEUDO_RULES = [
  {
    id: "pseudo.pseudo_total_elemental_resistance",
    label: (total) => "+" + total + "% total Elemental Resistance",
    weight: (key) => (resistanceOf(key) || { elemental: 0 }).elemental,
    on: () => true,
  },
  {
    id: "pseudo.pseudo_total_chaos_resistance",
    label: (total) => "+" + total + "% total Chaos Resistance",
    weight: (key) => ((resistanceOf(key) || {}).chaos ? 1 : 0),
    present: (kinds) => kinds.some((kind) => kind !== "rune"),
    on: () => true,
  },
  {
    id: "pseudo.pseudo_total_life",
    label: (total) => "+" + total + " total maximum Life",
    weight: (key) => (key === "# to maximum life" ? 1 : STRENGTH_KEYS.has(key) ? 2 : 0),
    covers: (key) => key === "# to maximum life",
    present: (kinds, keys) => keys.includes("# to maximum life"),
    on: () => true,
  },
  {
    id: "pseudo.pseudo_increased_movement_speed",
    label: (total) => total + "% increased Movement Speed",
    weight: (key) => (key === "#% increased movement speed" ? 1 : 0),
    on: (kinds) => !(kinds.length === 1 && kinds[0] === "implicit"),
  },
];

const REQUIREMENTS = /^requires\b/i;
const PROPERTY_LINE = /^(quality|physical damage|elemental damage|fire damage|cold damage|lightning damage|chaos damage|critical hit chance|attacks per second|armour|evasion rating|energy shield|block chance|spirit|level|stack size|sockets)\s*:/i;

function hitCount(lines, index, preferLocal) {
  return lines.filter((line) => matchLine(line, index, preferLocal).id).length;
}

function tagSections(sections, stats, explicitIndex, holdsRunes) {
  return sections.map((lines, i) => {
    if (i === explicitIndex) return "explicit";
    if (REQUIREMENTS.test(lines[0])) return "requirements";
    if (i === 0 || lines.some((line) => PROPERTY_LINE.test(line))) return "properties";
    if (i > explicitIndex) return "other";
    const reads = (group) => hitCount(lines, stats.get(group), holdsRunes) * 2 >= lines.length;
    const implicit = reads("implicit");
    const rune = reads("rune");
    if (implicit && rune) return holdsRunes ? "rune" : "implicit";
    return rune ? "rune" : implicit ? "implicit" : "other";
  });
}

function pseudoRows(sources) {
  const rows = [];
  const covered = new Set();
  for (const rule of PSEUDO_RULES) {
    const parts = sources.map((source) => ({ source, weight: rule.weight(keyOf(source.text)) })).filter((p) => p.weight > 0);
    if (parts.length === 0) continue;
    const kinds = parts.map((p) => p.source.kind);
    if (rule.present && !rule.present(kinds, parts.map((p) => keyOf(p.source.text)))) continue;
    const total = roundTenth(parts.reduce((sum, p) => sum + p.weight * (p.source.value || 0), 0));
    if (total <= 0) continue;
    rows.push({ line: rule.label(total), matched: true, used: rule.on(kinds), ids: [rule.id], kind: "min", bound: minFor(total) });
    for (const p of parts) {
      if (p.source.at !== undefined && (!rule.covers || rule.covers(keyOf(p.source.text)))) covered.add(p.source.at);
    }
  }
  return { rows, covered };
}

function sourcesOf(item, ctx, tags, explicit, preferLocal) {
  const sources = explicit.matches.flatMap((m, at) => (m.id ? [{ kind: "explicit", text: m.text, value: m.value, at }] : []));
  item.sections.forEach((lines, i) => {
    if (tags[i] !== "implicit" && tags[i] !== "rune") return;
    for (const line of lines) {
      const m = matchLine(line, ctx.stats.get(tags[i]), preferLocal);
      if (m.id) sources.push({ kind: tags[i], text: m.text, value: m.value });
    }
  });
  return sources;
}

const hasLine = (item, word) => (item.sections || []).some((lines) => lines.some((line) => line.trim().toLowerCase() === word));
const isModifiable = (item) => !item.corrupted && !hasLine(item, "mirrored") && !hasLine(item, "sanctified");

function readProperties(item, tags) {
  const lines = item.sections.flatMap((section, i) => (tags[i] === "properties" ? section : []));
  const number = (re) => {
    const m = lines.map((line) => line.match(re)).find(Boolean);
    return m ? Number(m[1].replace(/,/g, "")) : null;
  };
  const averageDamage = (re) =>
    lines
      .filter((line) => re.test(line))
      .flatMap((line) => [...line.matchAll(/(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/g)])
      .reduce((sum, m) => sum + (Number(m[1]) + Number(m[2])) / 2, 0);
  return {
    quality: number(/^quality\s*:\s*\+?(\d+)/i) || 0,
    attacksPerSecond: number(/^attacks per second\s*:\s*(\d+(?:\.\d+)?)/i),
    physical: averageDamage(/^physical damage\s*:/i),
    elemental: averageDamage(/^(?:fire|cold|lightning|elemental) damage\s*:/i),
    armour: number(/^armour\s*:\s*([\d,]+)/i),
    evasion: number(/^evasion rating\s*:\s*([\d,]+)/i),
    energyShield: number(/^energy shield\s*:\s*([\d,]+)/i),
  };
}

const ARMOUR_KEYS = new Set([
  "# to armour",
  "# to evasion rating",
  "# to maximum energy shield",
  "#% increased armour",
  "#% increased evasion rating",
  "#% increased energy shield",
  "#% increased armour and evasion",
  "#% increased armour and energy shield",
  "#% increased evasion and energy shield",
  "#% increased armour, evasion and energy shield",
]);
const WEAPON_DAMAGE_KEYS = new Set([
  "adds # to # physical damage",
  "#% increased physical damage",
  "adds # to # fire damage",
  "adds # to # cold damage",
  "adds # to # lightning damage",
]);
const PHYSICAL_CATEGORIES = new Set([
  "weapon.onesword",
  "weapon.twosword",
  "weapon.oneaxe",
  "weapon.twoaxe",
  "weapon.onemace",
  "weapon.twomace",
  "weapon.bow",
  "weapon.crossbow",
  "weapon.warstaff",
  "weapon.spear",
  "weapon.flail",
  "weapon.trap",
]);

function propertyRow(line, slot, value) {
  return { line: line + ": " + Math.round(value), matched: true, used: true, slot, kind: "min", bound: minFor(value) };
}

function weaponRows(properties, scale, category) {
  const { attacksPerSecond, physical, elemental } = properties;
  if (!attacksPerSecond || (!physical && !elemental)) return [];
  const physicalDps = physical * scale * attacksPerSecond;
  const elementalDps = elemental * attacksPerSecond;
  const totalDps = physicalDps + elementalDps;
  const rows = [];
  if (elemental) {
    rows.push(propertyRow("Total DPS", ["equipment_filters", "dps"], totalDps));
    if (elementalDps / totalDps >= 0.15) rows.push(propertyRow("Elemental DPS", ["equipment_filters", "edps"], elementalDps));
  }
  if (physical && physicalDps / totalDps >= 0.67) {
    const row = propertyRow("Physical DPS", ["equipment_filters", "pdps"], physicalDps);
    row.used = PHYSICAL_CATEGORIES.has(category);
    rows.push(row);
  }
  return rows;
}

function armourRows(properties, scale) {
  return [
    ["Armour", "ar", properties.armour],
    ["Evasion Rating", "ev", properties.evasion],
    ["Energy Shield", "es", properties.energyShield],
  ]
    .filter(([, , value]) => value)
    .map(([label, id, value]) => propertyRow(label, ["equipment_filters", id], value * scale));
}

function propertyRows(item, tags, matches) {
  const category = String(item.category || "");
  const isWeapon = category.startsWith("weapon.");
  const isArmour = category.startsWith("armour.");
  if (!isWeapon && !isArmour) return { rows: [], covered: new Set() };
  const properties = readProperties(item, tags);
  const quality = isModifiable(item) ? Math.max(20, properties.quality) : properties.quality;
  const scale = (1 + quality / 100) / (1 + properties.quality / 100);
  const rows = isWeapon ? weaponRows(properties, scale, category) : armourRows(properties, scale);
  const keys = isWeapon ? WEAPON_DAMAGE_KEYS : ARMOUR_KEYS;
  const covered = new Set();
  if (rows.length > 0) matches.forEach((m, i) => m.id && keys.has(keyOf(m.text)) && covered.add(i));
  return { rows, covered };
}

function explicitRow(m) {
  if (!m.id) return { line: m.line, matched: false, used: false };
  const { kind, bound } = defaultBound(m.id, m.value);
  return { line: m.line, matched: true, used: false, ids: m.ids, kind, bound };
}

function rareRows(item, ctx, explicit, preferLocal) {
  const tags = tagSections(item.sections, ctx.stats, explicit.index, preferLocal);
  const pseudo = pseudoRows(sourcesOf(item, ctx, tags, explicit, preferLocal));
  const properties = propertyRows(item, tags, explicit.matches);
  const left = explicit.matches.flatMap((m, i) => (pseudo.covered.has(i) || properties.covered.has(i) ? [] : [explicitRow(m)]));
  return [...properties.rows, ...pseudo.rows, ...left];
}

function withEdits(rows, edits) {
  if (!edits) return rows;
  return rows.map((row, i) => (row.matched && edits[i] ? { ...row, used: edits[i].on, bound: edits[i].bound } : row));
}

function prefersLocal(item, ctx) {
  if (ctx.categories.has(item.category)) return /^(weapon|armour)(?:\.|$)/.test(item.category);
  const group = ctx.groups && ctx.groups.get(String(item.base_type || "").trim().toLowerCase());
  return group === "weapon" || group === "armour";
}

function statGroups(picked) {
  const singles = picked.filter((m) => m.ids.length === 1);
  const groups = [];
  if (singles.length > 0) groups.push({ type: "and", filters: singles.map((m) => filterWith(m.ids[0], m.kind, m.bound)) });
  for (const m of picked.filter((m) => m.ids.length > 1)) {
    groups.push({ type: "count", value: { min: 1 }, filters: m.ids.map((id) => filterWith(id, m.kind, m.bound)) });
  }
  return groups;
}

function pickedText(count, scope) {
  if (count === 0) return "no filters, " + scope + " only";
  return count + (count === 1 ? " filter" : " filters") + " on, all required";
}

function listingFilters(item, rarity, filters, used, notCorrupted) {
  const equipment = ["normal", "magic", "rare"].includes(rarity);
  if (["normal", "magic", "rare", "unique"].includes(rarity) && notCorrupted) {
    setFilter(filters, "misc_filters", "corrupted", { option: "false" });
    used.push("not corrupted");
  }
  if (equipment && !hasLine(item, "mirrored")) {
    setFilter(filters, "misc_filters", "mirrored", { option: "false" });
    used.push("not mirrored");
  }
  if (equipment && !item.corrupted && !hasLine(item, "sanctified")) {
    setFilter(filters, "misc_filters", "sanctified", { option: "false" });
    used.push("not sanctified");
  }
}

function readLevelQualitySockets(item) {
  const lines = (item.sections || []).flat();
  const number = (re) => {
    const m = lines.map((line) => line.match(re)).find(Boolean);
    return m ? Number(m[1]) : 0;
  };
  const sockets = lines.map((line) => line.match(/^sockets\s*:\s*(.+)$/i)).find(Boolean);
  return {
    level: number(/^level\s*:\s*(\d+)/i),
    quality: number(/^quality\s*:\s*\+?(\d+)/i),
    sockets: !sockets ? 0 : /^\d+$/.test(sockets[1].trim()) ? Number(sockets[1]) : sockets[1].replace(/[\s-]/g, "").length,
  };
}

const CONTROL_NAMES = { runes: "rune sockets", ilvl: "item level", gemLevel: "level", gemSockets: "sockets", quality: "quality" };
const CONTROL_KEYS = Object.keys(CONTROL_NAMES);
export { CONTROL_KEYS };

function qualityOn(item, rarity, quality) {
  if (rarity === "gem") return quality >= 16;
  if (item.category === "flask.charm") return quality >= 10;
  return rarity !== "rare" && quality > 20;
}

function controlRows(item, rarity, overrides) {
  const { level, quality, sockets } = readLevelQualitySockets(item);
  const equipment = ["normal", "magic", "rare", "unique"].includes(rarity);
  const runes = Number(item.rune_sockets) || 0;
  const rows = [];
  const add = (key, label, value, on, slot) => {
    if (!(value > 0)) return;
    const edit = overrides && overrides[key];
    rows.push({ key, label, slot, on: edit ? edit.on : on, value: edit ? edit.value : value });
  };
  if (equipment) add("runes", "Rune Sockets", runes, false, ["equipment_filters", "rune_sockets"]);
  if (equipment) add("ilvl", "Item Level", Number(item.item_level) || 0, false, ["type_filters", "ilvl"]);
  if (rarity === "gem") {
    add("gemLevel", "Level", level, level >= 19, ["misc_filters", "gem_level"]);
    add("gemSockets", "Sockets", sockets, sockets >= 3, ["misc_filters", "gem_sockets"]);
  }
  if (equipment || rarity === "gem") add("quality", "Quality", quality, qualityOn(item, rarity, quality), ["type_filters", "quality"]);
  return rows;
}

function applyControls(rows, filters) {
  for (const row of rows) {
    if (row.on && Number.isFinite(row.value)) setFilter(filters, row.slot[0], row.slot[1], { min: row.value });
  }
}

const onCount = (rows) => rows.filter((row) => row.on && Number.isFinite(row.value)).length;
const controlTexts = (rows) =>
  rows.filter((row) => row.on && Number.isFinite(row.value)).map((row) => CONTROL_NAMES[row.key] + " " + row.value + "+");

export function buildQuery(item, ctx, edits = null, options = null) {
  const query = { status: { option: ctx.status || "securable" } };
  const used = [];
  const filters = { trade_filters: { filters: { collapse: { option: "true" } } } };
  const rarity = String(item.rarity || "").toLowerCase();
  const base = String(item.base_type || "").trim();
  const name = String(item.name || "").trim();
  const knownBase = ctx.types.get(base.toLowerCase());
  const categoryKnown = ctx.categories.has(item.category);
  const notCorrupted = options && typeof options.notCorrupted === "boolean" ? options.notCorrupted : !item.corrupted;
  const corruptible = ["normal", "magic", "rare", "unique"].includes(rarity);
  const controls = controlRows(item, rarity, options && options.controls);
  let deferred = false;
  let scope = { available: false, exact: true, exactLabel: "", categoryLabel: "" };
  const finish = (explicit, mods = []) => {
    listingFilters(item, rarity, filters, used, notCorrupted);
    applyControls(controls, filters);
    query.filters = filters;
    return {
      body: { query, sort: { price: "asc" } },
      used,
      explicit,
      mods,
      deferred,
      controls,
      scope,
      corrupted: { available: corruptible, not: notCorrupted },
    };
  };

  if (rarity === "unique" && name) {
    const exact = !(options && options.scope === "category" && categoryKnown);
    scope = { available: categoryKnown, exact, exactLabel: displayName(name, ctx.names), categoryLabel: ctx.categories.get(item.category) || "" };
    if (exact) {
      query.name = ctx.names.get(name.toLowerCase()) || name;
      if (knownBase) query.type = knownBase;
      used.push("unique " + displayName(name, ctx.names));
    } else {
      setFilter(filters, "type_filters", "category", { option: item.category });
      setFilter(filters, "type_filters", "rarity", { option: "unique" });
      used.push(scope.categoryLabel, "unique");
    }
    used.push(...controlTexts(controls));
    return finish(null);
  }

  if (rarity === "rare" || rarity === "magic") {
    const local = prefersLocal(item, ctx);
    const explicit = findExplicitSection(item.sections || [], ctx.stats.get("explicit"), local);
    const rows = explicit ? rareRows(item, ctx, explicit, local) : [];
    if (rows.some((m) => m.matched)) {
      const mods = withEdits(rows, edits);
      const picked = mods.filter((m) => m.used);
      const groups = statGroups(picked.filter((m) => m.ids));
      if (groups.length > 0) query.stats = groups;
      for (const m of picked) if (m.slot && m.bound !== null) setFilter(filters, m.slot[0], m.slot[1], { [m.kind]: m.bound });
      setFilter(filters, "type_filters", "rarity", { option: "nonunique" });
      const relaxable = categoryKnown && Boolean(knownBase);
      const exact = relaxable && Boolean(options && options.scope === "exact");
      scope = { available: relaxable, exact, exactLabel: knownBase || base, categoryLabel: ctx.categories.get(item.category) || "" };
      let place = "base type";
      if (categoryKnown && !exact) {
        setFilter(filters, "type_filters", "category", { option: item.category });
        used.push(scope.categoryLabel);
        place = "category";
      } else if (knownBase) {
        query.type = knownBase;
        used.push(knownBase);
      }
      used.push(pickedText(picked.length + onCount(controls), place));
      deferred = categoryKnown && item.category !== "flask.charm";
      return finish(explicit, mods);
    }
  }

  const type = knownBase || ctx.types.get(name.toLowerCase());
  if (!type) throw new StageError("match", "Unknown item: " + (name || base || "nothing read"));
  query.type = type;
  used.push(type, ...controlTexts(controls));
  return finish(null);
}

export function summarizeListings(fetchJson, limit) {
  return (fetchJson.result || [])
    .filter((r) => r && r.listing && r.listing.price)
    .slice(0, limit)
    .map((r) => ({
      amount: r.listing.price.amount,
      currency: r.listing.price.currency,
      indexed: r.listing.indexed,
    }));
}

export function ageText(iso, now) {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (minutes < 60) return minutes + "m";
  const hours = Math.round(minutes / 60);
  return hours < 48 ? hours + "h" : Math.round(hours / 24) + "d";
}

export class StageError extends Error {
  constructor(stage, message, status) {
    super(message);
    this.stage = stage;
    this.status = status || null;
  }
}
