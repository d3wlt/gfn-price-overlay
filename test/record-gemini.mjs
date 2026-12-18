import { readFileSync, writeFileSync } from "node:fs";
import { readTooltip, DEFAULT_MODEL } from "../extension/lib/gemini.js";
import { categoryMap } from "../extension/lib/trade.js";

const [image, out] = process.argv.slice(2);
const categories = categoryMap(JSON.parse(readFileSync(new URL("./fixtures/filters.json", import.meta.url))));
let raw = null;
const recordingFetch = async (url, init) => {
  const response = await fetch(url, init);
  raw = await response.clone().json();
  return response;
};
const started = Date.now();
const { item, usage } = await readTooltip({
  apiKey: process.env.GEMINI_API_KEY,
  model: process.env.GEMINI_MODEL || DEFAULT_MODEL,
  jpegBase64: readFileSync(image).toString("base64"),
  categoryIds: [...categories.keys()],
  fetchImpl: recordingFetch,
});
writeFileSync(out, JSON.stringify(raw, null, 1));
console.log("seconds", (Date.now() - started) / 1000, "usage", usage.promptTokenCount, usage.candidatesTokenCount);
console.log(JSON.stringify(item, null, 1));
