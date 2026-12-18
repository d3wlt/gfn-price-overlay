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

function minFor(value) {
  if (value === null || value <= 0) return null;
  const min = value * 0.85;
  return value >= 10 ? Math.floor(min) : Math.floor(min * 10) / 10;
}

function maxFor(value) {
  if (value === null || value === 0) return null;
  const max = value * (value > 0 ? 1.15 : 0.85);
  return Math.abs(value) >= 10 ? Math.ceil(max - 1e-9) : Math.ceil(max * 10 - 1e-9) / 10;
}

function defaultBound(id, value) {
  const lower = LOWER_IS_BETTER.has(id);
  return { kind: lower ? "max" : "min", bound: lower ? maxFor(value) : minFor(value) };
}

function filterWith(id, kind, bound) {
  return bound === null ? { id } : { id, value: { [kind]: bound } };
}

const ELEMENTS = new Set(["fire", "cold", "lightning"]);
const TOTAL_ELEMENTAL = "pseudo.pseudo_total_elemental_resistance";

function elementalWeight(text) {
  const t = String(text).toLowerCase().replace(/^[+-]?#%\s*/, "");
  if (t === "to all elemental resistances") return 3;
  const m = t.match(/^to (\w+)(?: and (\w+))? resistances?$/);
  return m ? [m[1], m[2]].filter((e) => ELEMENTS.has(e)).length : 0;
}

function withElementalTotal(mods, matches, edits) {
  const weights = matches.map((m) => (m.id ? elementalWeight(m.text) : 0));
  if (weights.filter((w) => w > 0).length < 2) return mods;
  const total = matches.reduce((sum, m, i) => sum + weights[i] * (m.value || 0), 0);
  if (total <= 0) return mods;
  const edit = edits && edits[mods.length];
  if (!edits) weights.forEach((w, i) => w > 0 && (mods[i].used = false));
  mods.push({
    line: "+" + total + "% total Elemental Resistance",
    matched: true,
    used: edit ? edit.on : true,
    ids: [TOTAL_ELEMENTAL],
    kind: "min",
    bound: edit ? edit.bound : minFor(total),
  });
  return mods;
}

function modsOf(explicit, edits) {
  const mods = explicit.matches.map((m, i) => {
    if (!m.id) return { line: m.line, matched: false, used: false };
    const { kind, bound } = defaultBound(m.id, m.value);
    const edit = edits && edits[i];
    return {
      line: m.line,
      matched: true,
      used: edit ? edit.on : true,
      ids: m.ids,
      kind,
      bound: edit ? edit.bound : bound,
    };
  });
  return withElementalTotal(mods, explicit.matches, edits);
}

function prefersLocal(item, ctx) {
  if (ctx.categories.has(item.category)) return /^(weapon|armour)(?:\.|$)/.test(item.category);
  const group = ctx.groups && ctx.groups.get(String(item.base_type || "").trim().toLowerCase());
  return group === "weapon" || group === "armour";
}

function statGroups(picked, edited) {
  const singles = picked.filter((m) => m.ids.length === 1);
  const multis = picked.filter((m) => m.ids.length > 1);
  const allowMiss = !edited && picked.length >= 3 && singles.length >= 2;
  const groups = [];
  if (singles.length > 0) {
    const filters = singles.map((m) => filterWith(m.ids[0], m.kind, m.bound));
    groups.push(allowMiss ? { type: "count", value: { min: singles.length - 1 }, filters } : { type: "and", filters });
  }
  for (const m of multis) {
    groups.push({ type: "count", value: { min: 1 }, filters: m.ids.map((id) => filterWith(id, m.kind, m.bound)) });
  }
  return { groups, missed: allowMiss ? 1 : 0 };
}

function pickedText(count) {
  if (count === 0) return "no mods, base type only";
  return count === 1 ? "1 mod you picked" : count + " mods you picked, all required";
}

function listingFilters(item, rarity, used) {
  const filters = { trade_filters: { filters: { collapse: { option: "true" } } } };
  if (["normal", "magic", "rare", "unique"].includes(rarity) && !item.corrupted) {
    filters.misc_filters = { filters: { corrupted: { option: "false" } } };
    used.push("not corrupted");
  }
  return filters;
}

export function buildQuery(item, ctx, edits = null) {
  const query = { status: { option: ctx.status || "securable" } };
  const used = [];
  const rarity = String(item.rarity || "").toLowerCase();
  const base = String(item.base_type || "").trim();
  const name = String(item.name || "").trim();
  const knownBase = ctx.types.get(base.toLowerCase());
  const finish = (explicit, mods = []) => {
    query.filters = { ...query.filters, ...listingFilters(item, rarity, used) };
    return { body: { query, sort: { price: "asc" } }, used, explicit, mods };
  };

  if (rarity === "unique" && name) {
    query.name = ctx.names.get(name.toLowerCase()) || name;
    if (knownBase) query.type = knownBase;
    used.push("unique " + name);
    return finish(null);
  }

  if (rarity === "rare" || rarity === "magic") {
    const explicit = findExplicitSection(item.sections || [], ctx.stats.get("explicit"), prefersLocal(item, ctx));
    if (explicit && explicit.matches.some((m) => m.id)) {
      const mods = modsOf(explicit, edits);
      const picked = mods.filter((m) => m.used);
      const { groups, missed } = statGroups(picked, !!edits);
      if (groups.length > 0) query.stats = groups;
      const typeFilters = { rarity: { option: "nonunique" } };
      if (ctx.categories.has(item.category)) {
        typeFilters.category = { option: item.category };
        used.push(ctx.categories.get(item.category));
      } else if (knownBase) {
        query.type = knownBase;
        used.push(knownBase);
      }
      query.filters = { type_filters: { filters: typeFilters } };
      used.push(
        edits
          ? pickedText(picked.length)
          : (missed === 0 ? "all " + picked.length : picked.length - missed + " of " + picked.length) + " mods at 85%+ of yours"
      );
      return finish(explicit, mods);
    }
  }

  const type = knownBase || ctx.types.get(name.toLowerCase());
  if (!type) throw new StageError("match", "Unknown item: " + (name || base || "nothing read"));
  query.type = type;
  used.push(type);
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
