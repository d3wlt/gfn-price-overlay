import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildQuery, buildStatIndex, buildTypeMap, buildNameMap, buildGroupMap } from "../extension/lib/item.js";
import { parseGeminiPayload } from "../extension/lib/gemini.js";
import { categoryMap } from "../extension/lib/trade.js";
import { parseRates, estimatePrice, inDivine } from "../extension/lib/price.js";

const CHROME = process.env.CFT_BIN;
const outDir = process.argv[2] || "/tmp/gfn-panel-preview";
const background = process.argv[3] || new URL("./fixtures/spirit-fang-1280.jpg", import.meta.url).pathname;
const only = process.argv[4];
const contentJs = pathToFileURL(new URL("../extension/content.js", import.meta.url).pathname).href;
const keysJs = pathToFileURL(new URL("../extension/keys.js", import.meta.url).pathname).href;
const fixture = (name) => JSON.parse(readFileSync(new URL("./fixtures/" + name, import.meta.url)));

const ctx = {
  stats: buildStatIndex(fixture("stats.json")),
  types: buildTypeMap(fixture("items.json"), fixture("static.json")),
  names: buildNameMap(fixture("items.json")),
  categories: categoryMap(fixture("filters.json")),
  groups: buildGroupMap(fixture("items.json")),
};
const rates = parseRates(fixture("ninja-currency.json"));
const spiritFang = parseGeminiPayload(fixture("gemini-spirit-fang.json"));
const rareQuery = buildQuery(spiritFang, ctx);
const rareMods = rareQuery.mods.map(({ line, matched, used, kind, bound }) => ({ line, matched, used, kind, bound }));
const ringQuery = buildQuery({
  rarity: "rare",
  name: "Woe Loop",
  base_type: "Ruby Ring",
  category: "accessory.ring",
  sections: [["+85 to maximum Life", "+30% to Fire Resistance", "+20% to Cold Resistance", "+10% to all Elemental Resistances", "+15% to Chaos Resistance"]],
}, ctx);
const uniqueQuery = buildQuery({ rarity: "unique", name: "Agnar", base_type: "Vampiric Longsword", sections: [] }, ctx);

const view = ({ controls, scope, corrupted }) => ({
  controls: controls.map(({ key, label, on, value }) => ({ key, label, on, value })),
  scope,
  corrupted,
});
const bodyQuery = buildQuery({
  rarity: "rare",
  name: "Doom Shell",
  base_type: "Vaal Cuirass",
  category: "armour.chest",
  item_level: 82,
  corrupted: true,
  rune_sockets: 2,
  sections: [["Quality: +20%"], ["+128 to maximum Energy Shield", "+41% to Cold Resistance"]],
}, ctx);
const stressMods = [
  { line: "+128 to maximum Energy Shield", matched: true, used: true, kind: "min", bound: 108 },
  { line: "112% increased Evasion Rating and Energy Shield", matched: true, used: true, kind: "min", bound: 95 },
  { line: "+41% to Cold Resistance", matched: true, used: true, kind: "min", bound: 34 },
  { line: "1% increased Spirit Reservation Efficiency of Buff Skills per 100 Maximum Life", matched: false, used: false },
  { line: "+38% to Lightning Resistance", matched: true, used: false, kind: "min", bound: 32 },
  { line: "18% increased Stun Threshold while you have at least 200 Strength", matched: true, used: true, kind: "min", bound: null },
  { line: "20% increased Attribute Requirements", matched: true, used: true, kind: "max", bound: 23 },
];
const ok = (result) => {
  const estimate = estimatePrice(result.listings, rates, result.total);
  if (estimate && estimate.mode === "converted") {
    const perUnit = estimate.unit === "divine" ? 1 : rates.exaltedPerDivine;
    for (const l of result.listings) l.converted = inDivine(l.amount, l.currency, rates) * perUnit;
  }
  const total = result.ms;
  const ms = result.pending
    ? { data: 40, gemini: Math.round(total * 0.8), rates: 0 }
    : { data: 40, gemini: Math.round(total * 0.4), search: Math.round(total * 0.3), fetch: Math.round(total * 0.2), rates: 0 };
  ms.total = total;
  return { ok: true, version: "0.7.2", result: { ...result, estimate, ms } };
};
const cases = {
  rare: ok({
    item: { name: "Spirit Fang", base: "Holy Longsword", rarity: "rare", corrupted: false },
    ...view(rareQuery),
    league: "Conquerors of Wraeclast",
    used: rareQuery.used,
    total: 3,
    listings: [
      { amount: 8, currency: "divine", age: "4h" },
      { amount: 200, currency: "divine", age: "5h" },
      { amount: 388, currency: "divine", age: "42m" },
    ],
    mods: rareMods,
    tokens: 1985,
    ms: 4700,
  }),
  unique: ok({
    item: { name: "Agnar", base: "Vampiric Longsword", rarity: "unique", corrupted: false },
    league: "Conquerors of Wraeclast",
    used: uniqueQuery.used,
    total: 41,
    listings: [
      { amount: 12, currency: "exalted", age: "2h" },
      { amount: 15, currency: "exalted", age: "1d" },
      { amount: 15, currency: "exalted", age: "6h" },
      { amount: 18, currency: "exalted", age: "19m" },
      { amount: 20, currency: "exalted", age: "3d" },
      { amount: 22.5, currency: "exalted", age: "8h" },
      { amount: 25, currency: "exalted", age: "2d" },
      { amount: 30, currency: "exalted", age: "11h" },
    ],
    mods: [],
    tokens: 1712,
    ms: 6100,
  }),
  mixed: ok({
    item: { name: "Spirit Fang", base: "Holy Longsword", rarity: "rare", corrupted: false },
    ...view(rareQuery),
    league: "Conquerors of Wraeclast",
    cached: true,
    used: rareQuery.used,
    total: 1284,
    listings: [
      { amount: 1, currency: "divine", age: "35m" },
      { amount: 160, currency: "exalted", age: "4h" },
      { amount: 1.5, currency: "divine", age: "1d" },
      { amount: 40, currency: "chaos", age: "9h" },
      { amount: 2, currency: "divine", age: "2h" },
    ],
    mods: rareMods,
    tokens: 2004,
    ms: 8300,
  }),
  stress: ok({
    item: { name: "Dread Ruin", base: "Expert Feathered Robe of the Underground Wilderness", rarity: "rare", corrupted: true },
    league: "HC Conquerors of Wraeclast",
    used: ["Body Armour", "4 filters on, all required", "not corrupted"],
    total: 10000,
    listings: [
      { amount: 1250, currency: "exalted", age: "3m" },
      { amount: 1300, currency: "exalted", age: "48m" },
      { amount: 1450.5, currency: "exalted", age: "2h" },
      { amount: 1500, currency: "exalted", age: "4h" },
      { amount: 1999, currency: "exalted", age: "23h" },
      { amount: 2000, currency: "exalted", age: "2d" },
      { amount: 2100, currency: "exalted", age: "6d" },
      { amount: 2400, currency: "exalted", age: "12d" },
    ],
    mods: stressMods,
    tokens: 2311,
    ms: 14800,
  }),
  empty: ok({
    item: { name: "Divine Orb", base: "Divine Orb", rarity: "currency", corrupted: false },
    league: "Standard",
    used: ["Divine Orb"],
    total: 0,
    listings: [],
    mods: [],
    tokens: 1405,
    ms: 3900,
  }),
  ring: ok({
    item: { name: "Woe Loop", base: "Ruby Ring", rarity: "rare", corrupted: false },
    ...view(ringQuery),
    league: "Conquerors of Wraeclast",
    used: ringQuery.used,
    total: 41,
    listings: [
      { amount: 12, currency: "exalted", age: "9m" },
      { amount: 15, currency: "exalted", age: "1h" },
      { amount: 18, currency: "exalted", age: "3h" },
      { amount: 20, currency: "exalted", age: "1d" },
    ],
    mods: ringQuery.mods.map(({ line, matched, used, kind, bound }) => ({ line, matched, used, kind, bound })),
    tokens: 1620,
    ms: 4100,
  }),
  pending: ok({
    item: { name: "Spirit Fang", base: "Holy Longsword", rarity: "rare", corrupted: false },
    ...view(rareQuery),
    league: "Conquerors of Wraeclast",
    pending: true,
    used: rareQuery.used,
    total: 0,
    listings: [],
    mods: rareMods,
    tokens: 1985,
    ms: 2400,
  }),
  pendingring: ok({
    item: { name: "Woe Loop", base: "Ruby Ring", rarity: "rare", corrupted: false },
    ...view(ringQuery),
    league: "Conquerors of Wraeclast",
    pending: true,
    used: ringQuery.used,
    total: 0,
    listings: [],
    mods: ringQuery.mods.map(({ line, matched, used, kind, bound }) => ({ line, matched, used, kind, bound })),
    tokens: 1620,
    ms: 2100,
  }),
  pendingbody: ok({
    item: { name: "Doom Shell", base: "Vaal Cuirass", rarity: "rare", corrupted: true },
    league: "Conquerors of Wraeclast",
    ...view(bodyQuery),
    pending: true,
    used: bodyQuery.used,
    total: 0,
    listings: [],
    mods: bodyQuery.mods.map(({ line, matched, used, kind, bound }) => ({ line, matched, used, kind, bound })),
    tokens: 1700,
    ms: 2200,
  }),
  editbody: "pendingbody",
  edit: "stress",
  editring: "ring",
  editrare: "rare",
  editunique: "unique",
  errorlong: {
    ok: false,
    version: "0.1.0",
    stage: "gemini",
    status: 400,
    message: "API key not valid. Please pass a valid API key. https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?reason=API_KEY_INVALID&domain=googleapis.com&metadata=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  },
  error: { ok: false, version: "0.1.0", stage: "trade", status: 429, message: "trade API limit, wait 58 s" },
  reading: null,
};

const page = (name) => `<!doctype html><html><head><meta charset="utf-8"><title>panel ${name}</title></head>
<body style="margin:0;background:#000;overflow:hidden">
<img src="${pathToFileURL(background).href}" style="position:fixed;inset:0;width:100vw;height:100vh;object-fit:contain">
<video id="v" autoplay muted playsinline style="position:fixed;right:0;bottom:0;width:4px;height:4px;opacity:0"></video>
<pre id="metrics" style="position:fixed;right:8px;bottom:4px;margin:0;color:#7f7;font:12px monospace"></pre>
<script>
const response = ${JSON.stringify(typeof cases[name] === "string" ? cases[cases[name]] : cases[name]).replace(/</g, "\\u003c")};
const editing = ${typeof cases[name] === "string"};
Object.defineProperty(window, "chrome", {
  configurable: true,
  value: { runtime: { getManifest: () => ({ version: "0.1.0" }), sendMessage: () => response === null ? new Promise(() => {}) : Promise.resolve(response) } },
});
const c = document.createElement("canvas");
c.width = 64; c.height = 36;
const g = c.getContext("2d");
setInterval(() => { g.fillStyle = "#334"; g.fillRect(0, 0, 64, 36); }, 33);
document.getElementById("v").srcObject = c.captureStream(30);
function fire() {
  const v = document.getElementById("v");
  if (!v.videoWidth) return requestAnimationFrame(fire);
  dispatchEvent(new KeyboardEvent("keydown", { code: "F9", key: "F9", bubbles: true }));
  if (editing) setTimeout(() => dispatchEvent(new KeyboardEvent("keydown", { code: "F9", key: "F9", altKey: true, bubbles: true })), 100);
  setTimeout(() => {
    const p = document.querySelector("[popover]");
    const m = p ? { open: p.matches(":popover-open"), width: p.offsetWidth, height: p.offsetHeight, clipped: p.scrollHeight > p.clientHeight, clippedX: [p, ...p.querySelectorAll("*")].some((n) => n.scrollWidth > n.clientWidth + 1), e2eReading: p.textContent.startsWith("Reading item"), e2ePending: /Pick the mods you want/.test(p.textContent) && !/\\d listed/.test(p.textContent), e2eResult: /Spirit Fang/.test(p.textContent) && /\\d listed|No listings found/.test(p.textContent) && !/Price check failed/.test(p.textContent), animations: document.getAnimations().map((a) => a.playState), text: p.textContent.slice(0, 60) } : { panel: "missing" };
    document.getElementById("metrics").textContent = JSON.stringify(m);
    console.info("preview metrics " + JSON.stringify(m));
  }, 300);
}
fire();
</script>
<script src="${keysJs}"></script>
<script src="${contentJs}"></script>
</body></html>`;

mkdirSync(outDir, { recursive: true });
for (const name of Object.keys(cases)) {
  if (only && name !== only) continue;
  const html = join(outDir, name + ".html");
  writeFileSync(html, page(name));
  let lines = [];
  let metrics = null;
  for (let attempt = 0; attempt < 3 && !metrics; attempt++) {
    const shot = spawnSync(
      CHROME,
      [
        "--headless",
        "--hide-scrollbars",
        "--window-size=2048,1152",
        "--force-device-scale-factor=" + (process.env.DPR || 1),
        "--virtual-time-budget=8000",
        "--allow-file-access-from-files",
        "--enable-logging=stderr",
        "--v=0",
        "--screenshot=" + join(outDir, name + ".png"),
        pathToFileURL(html).href,
      ],
      { encoding: "utf8" }
    );
    lines = shot.stderr.split("\n").filter((l) => /CONSOLE|Uncaught/.test(l));
    metrics = lines.find((l) => l.includes("preview metrics"));
  }
  console.log(name + ": " + join(outDir, name + ".png") + " " + (metrics ? metrics.replace(/^.*preview metrics /, "").replace(/", source:.*$/, "") : "NO PANEL"));
  for (const l of lines) if (!l.includes("preview metrics")) console.log("  console: " + l.slice(0, 200));
}
