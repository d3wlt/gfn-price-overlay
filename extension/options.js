import { DEFAULT_MODEL } from "./lib/gemini.js";
import { defaultLeague } from "./lib/trade.js";

const keyInput = document.getElementById("key");
const leagueSelect = document.getElementById("league");
const modelInput = document.getElementById("model");
const statusSelect = document.getElementById("status-option");
const status = document.getElementById("status");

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

const settings = await chrome.storage.local.get(["geminiKey", "model", "league", "status"]);
keyInput.value = settings.geminiKey || "";
statusSelect.value = settings.status || "securable";
modelInput.value = settings.model || DEFAULT_MODEL;
if (settings.league) addOption(settings.league);
leagueSelect.value = settings.league || "";

loadLeagues().then((leagues) => {
  const chosen = leagueSelect.value;
  leagues.filter((id) => id !== chosen).forEach(addOption);
  leagueSelect.value = chosen || defaultLeague(leagues) || "";
});

document.getElementById("save").addEventListener("click", async () => {
  await chrome.storage.local.set({
    geminiKey: keyInput.value.trim(),
    model: modelInput.value.trim() || DEFAULT_MODEL,
    league: leagueSelect.value,
    status: statusSelect.value,
  });
  status.textContent = "Saved";
  setTimeout(() => (status.textContent = ""), 2000);
});
