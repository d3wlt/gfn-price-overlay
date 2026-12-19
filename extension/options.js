import { DEFAULT_MODEL, chosenModel } from "./lib/gemini.js";
import { defaultLeague } from "./lib/trade.js";

const keyInput = document.getElementById("key");
const leagueSelect = document.getElementById("league");
const modelInput = document.getElementById("model");
const statusSelect = document.getElementById("status-option");
const status = document.getElementById("status");
const editAfterCheckBox = document.getElementById("edit-after-check");

function addOption(id) {
  const option = document.createElement("option");
  option.value = id;
  option.textContent = id;
  leagueSelect.append(option);
}

async function loadLeagues() {
  try {
    const response = await fetch("https://www.pathofexile.com/api/trade2/data/leagues", {
      credentials: "omit",
      signal: AbortSignal.timeout(15000),
    });
    const json = await response.json();
    return json.result.map((l) => l.id);
  } catch {
    return [];
  }
}

const K = globalThis.gfnKeys;
const keysBox = document.getElementById("keys");
let recording = null;

function renderKeys() {
  const clashes = new Set(K.duplicates(keys).flatMap(([a, b]) => [a, b]));
  keysBox.replaceChildren();
  for (const [action, { label }] of Object.entries(K.ACTIONS)) {
    const name = document.createElement("span");
    name.textContent = label;
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.action = action;
    button.textContent = recording === action ? "Press a key..." : K.name(keys[action]);
    button.classList.toggle("recording", recording === action);
    button.classList.toggle("clash", clashes.has(action));
    button.addEventListener("click", () => {
      recording = recording === action ? null : action;
      renderKeys();
    });
    keysBox.append(name, button);
  }
}

addEventListener("mousedown", (e) => {
  if (!recording || e.target.closest("#keys button[data-action]")) return;
  recording = null;
  renderKeys();
}, true);
addEventListener("blur", () => {
  if (!recording) return;
  recording = null;
  renderKeys();
});

addEventListener("keydown", (e) => {
  if (!recording) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.repeat) return;
  if (e.code === "Escape") {
    recording = null;
    return renderKeys();
  }
  const binding = K.fromEvent(e);
  if (!binding) return;
  keys[recording] = binding;
  recording = null;
  renderKeys();
}, true);

document.getElementById("reset-keys").addEventListener("click", () => {
  keys = K.defaults();
  recording = null;
  renderKeys();
});

const settings = await chrome.storage.local.get(["geminiKey", "model", "league", "status", "keys", "editAfterCheck"]);
let keys = K.resolve(settings.keys);
renderKeys();
keyInput.value = settings.geminiKey || "";
statusSelect.value = settings.status || "securable";
editAfterCheckBox.checked = settings.editAfterCheck !== false;
modelInput.placeholder = DEFAULT_MODEL + " (default)";
modelInput.value = chosenModel(settings.model);
if (settings.league) addOption(settings.league);
leagueSelect.value = settings.league || "";

loadLeagues().then((leagues) => {
  const chosen = leagueSelect.value;
  leagues.filter((id) => id !== chosen).forEach(addOption);
  leagueSelect.value = chosen || defaultLeague(leagues) || "";
});

document.getElementById("save").addEventListener("click", async () => {
  const clashes = K.duplicates(keys);
  if (clashes.length > 0) {
    status.classList.add("bad");
    status.textContent = clashes[0][2] + " is used twice. Change one of them first.";
    return;
  }
  status.classList.remove("bad");
  await chrome.storage.local.set({
    keys: K.changed(keys),
    geminiKey: keyInput.value.trim(),
    model: modelInput.value.trim(),
    league: leagueSelect.value,
    status: statusSelect.value,
    editAfterCheck: editAfterCheckBox.checked,
  });
  status.textContent = "Saved";
  setTimeout(() => (status.textContent = ""), 2000);
});
