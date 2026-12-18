const NUMBER = /[+-]?\d+(?:\.\d+)?/g;
const SOURCE_SUFFIX = /\s*\((?:implicit|rune|crafted|enchant|fractured|desecrated|augmented)\)\s*$/i;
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

export function buildStatIndex(statsJson) {
  const index = new Map();
  for (const group of statsJson.result) {
    const byTemplate = new Map();
    for (const entry of group.entries) {
      const key = templateOf(entry.text).template;
      if (!byTemplate.has(key)) byTemplate.set(key, entry);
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

export function buildNameMap(itemsJson) {
  const names = new Map();
  for (const group of itemsJson.result) {
    for (const entry of group.entries) if (entry.name) names.set(entry.name.toLowerCase(), entry.name);
  }
  return names;
}

function statValue(values, negate) {
  if (values.length === 0) return null;
  const v = values.length >= 2 ? (values[0] + values[1]) / 2 : values[0];
  return negate ? -v : v;
}

export function matchLine(line, statsByTemplate) {
  const { template, values } = templateOf(line);
  const direct = statsByTemplate.get(template);
  if (direct) return { line, id: direct.id, text: direct.text, value: statValue(values, false) };
  for (const [a, b] of OPPOSITES) {
    for (const [from, to] of [[a, b], [b, a]]) {
      if (!template.includes(from)) continue;
      const swapped = statsByTemplate.get(template.replace(from, to));
      if (swapped) return { line, id: swapped.id, text: swapped.text, value: statValue(values, true) };
    }
  }
  return { line, id: null };
}

export function findExplicitSection(sections, explicitIndex) {
  for (let i = sections.length - 1; i >= 0; i--) {
    const matches = sections[i].map((line) => matchLine(line, explicitIndex));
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

export function buildQuery(item, ctx) {
  const query = { status: { option: ctx.status || "available" } };
  const used = [];
  const rarity = String(item.rarity || "").toLowerCase();
  const base = String(item.base_type || "").trim();
  const name = String(item.name || "").trim();
  const knownBase = ctx.types.get(base.toLowerCase());

  if (rarity === "unique" && name) {
    query.name = ctx.names.get(name.toLowerCase()) || name;
    if (knownBase) query.type = knownBase;
    used.push("unique " + name);
    return { body: { query, sort: { price: "asc" } }, used, explicit: null };
  }

  if (rarity === "rare" || rarity === "magic") {
    const explicit = findExplicitSection(item.sections || [], ctx.stats.get("explicit"));
    const matched = explicit ? explicit.matches.filter((m) => m.id) : [];
    if (matched.length > 0) {
      const filters = matched.map((m) => {
        const min = minFor(m.value);
        return min === null ? { id: m.id } : { id: m.id, value: { min } };
      });
      const need = matched.length >= 3 ? matched.length - 1 : matched.length;
      query.stats = [
        need === matched.length
          ? { type: "and", filters }
          : { type: "count", value: { min: need }, filters },
      ];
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
        (need === matched.length ? "all " + need : need + " of " + matched.length) + " mods at 85%+ of yours"
      );
      return { body: { query, sort: { price: "asc" } }, used, explicit };
    }
  }

  const type = knownBase || ctx.types.get(name.toLowerCase());
  if (!type) throw new StageError("match", "Unknown item: " + (name || base || "nothing read"));
  query.type = type;
  used.push(type);
  return { body: { query, sort: { price: "asc" } }, used, explicit: null };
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
