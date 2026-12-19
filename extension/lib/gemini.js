import { StageError } from "./item.js";

export const DEFAULT_MODEL = "gemini-4-helium";
const FORMER_DEFAULT_MODELS = ["gemini-3.5-flash-lite"];

export function chosenModel(saved) {
  return saved && !FORMER_DEFAULT_MODELS.includes(saved) ? saved : "";
}

export function buildPrompt(categoryIds) {
  return [
    "This is a frame from Path of Exile 2. Find the item tooltip: the framed box with the item name at the top and its properties and modifiers below.",
    "If no item tooltip is visible, return found=false and leave the other fields empty.",
    "rarity: from the name color. White = normal, blue = magic, yellow = rare, orange/brown = unique. Use currency for stackable currency, runes, omens and similar; gem for skill or support gems.",
    "name: the first header line (the unique or rare name; for magic items the full name). base_type: the base item type (the second header line for rares and uniques; for normal items and currency the only header line).",
    "category: the trade category id of the item, one of: " + categoryIds.join(", ") + ". Empty if none fits.",
    "item_level: the Item Level number if shown, else 0. corrupted: true if the tooltip says Corrupted.",
    "rune_sockets: the number of rune or soul core sockets shown on the item, 0 if none.",
    "sections: every text block below the header, in order. Start a new section at each horizontal separator line in the tooltip. Copy each line exactly as written, including numbers and + or - signs.",
    "If a number is followed by a range in parentheses, such as 161(155-169)%, keep only the number: 161%. Skip lines in curly braces such as { Prefix Modifier ... }.",
    "Never guess text you cannot read.",
  ].join("\n");
}

const SCHEMA = {
  type: "OBJECT",
  properties: {
    found: { type: "BOOLEAN" },
    rarity: { type: "STRING", enum: ["normal", "magic", "rare", "unique", "currency", "gem", "other"] },
    name: { type: "STRING" },
    base_type: { type: "STRING" },
    category: { type: "STRING" },
    item_level: { type: "INTEGER" },
    corrupted: { type: "BOOLEAN" },
    rune_sockets: { type: "INTEGER" },
    sections: { type: "ARRAY", items: { type: "ARRAY", items: { type: "STRING" } } },
  },
  required: ["found", "rarity", "name", "base_type", "category", "item_level", "corrupted", "rune_sockets", "sections"],
};

export async function readTooltip({ apiKey, model, jpegBase64, categoryIds, fetchImpl = fetch, timeoutMs = 30000 }) {
  const body = {
    contents: [
      {
        parts: [
          { inline_data: { mime_type: "image/jpeg", data: jpegBase64 } },
          { text: buildPrompt(categoryIds) },
        ],
      },
    ],
    generationConfig: { responseMimeType: "application/json", responseSchema: SCHEMA, temperature: 0, thinkingConfig: { thinkingLevel: "low" } },
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetchImpl(
      "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(body),
        signal: controller.signal,
        credentials: "omit",
      }
    );
  } catch (err) {
    throw new StageError("gemini", err.name === "AbortError" ? "timed out after " + timeoutMs / 1000 + " s" : String(err.message || err));
  } finally {
    clearTimeout(timer);
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = payload && payload.error && payload.error.message ? payload.error.message : "";
    throw new StageError("gemini", detail.slice(0, 160) || "request failed", response.status);
  }
  return { item: parseGeminiPayload(payload), usage: payload.usageMetadata || null };
}

export function parseGeminiPayload(payload) {
  const text =
    payload &&
    payload.candidates &&
    payload.candidates[0] &&
    payload.candidates[0].content &&
    payload.candidates[0].content.parts &&
    payload.candidates[0].content.parts.map((p) => p.text || "").join("");
  if (!text) throw new StageError("gemini", "empty answer");
  let item;
  try {
    item = JSON.parse(text);
  } catch {
    throw new StageError("gemini", "answer was not JSON");
  }
  item.rune_sockets = Number.isInteger(item.rune_sockets) && item.rune_sockets > 0 ? item.rune_sockets : 0;
  if (!Array.isArray(item.sections)) item.sections = [];
  item.sections = item.sections
    .filter(Array.isArray)
    .map((s) => s.filter((l) => typeof l === "string" && l.trim()))
    .filter((s) => s.length);
  return item;
}
