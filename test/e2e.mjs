import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = process.env.CFT_BIN;
const [framePath, shotPath] = process.argv.slice(2);
const extensionDir = new URL("../extension", import.meta.url).pathname;
const profile = mkdtempSync(join(tmpdir(), "gfn-e2e-"));
const PORT = 9333;

const frameDataUrl = "data:image/jpeg;base64," + readFileSync(framePath).toString("base64");
const page = `<!doctype html><html><head><title>GeForce NOW</title></head>
<body style="margin:0;background:#000">
<main id="fullscreen-container" style="width:100vw;height:100vh;background:#000">
<video id="remote-video" autoplay muted playsinline style="width:100%;height:100%;object-fit:contain"></video>
</main>
<script>
window.gameKeys = [];
document.addEventListener("keydown", (e) => window.gameKeys.push(e.code));
window.gameClicks = 0;
window.lockErrors = 0;
document.addEventListener("pointerlockerror", () => window.lockErrors++);
document.addEventListener("mousedown", () => { window.gameClicks++; document.getElementById("remote-video").requestPointerLock(); });
const img = new Image();
img.onload = () => {
  const c = document.createElement("canvas"); c.width = 2560; c.height = 1440;
  const g = c.getContext("2d");
  setInterval(() => g.drawImage(img, 0, 0, 2560, 1440), 33);
  document.getElementById("remote-video").srcObject = c.captureStream(30);
};
img.src = ${JSON.stringify(frameDataUrl)};
</script></body></html>`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, expected, ok, actual) {
  results.push({ name, expected, ok, actual });
  console.log((ok ? "PASS " : "FAIL ") + name + " | expected: " + expected + " | actual: " + actual);
}

const chrome = spawn(CHROME, [
  "--user-data-dir=" + profile,
  "--remote-debugging-port=" + PORT,
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-extensions-except=" + extensionDir,
  "--load-extension=" + extensionDir,
  "--window-size=1440,900",
  "about:blank",
], { stdio: "ignore" });

try {
  let version = null;
  for (let i = 0; i < 40 && !version; i++) {
    await sleep(250);
    version = await fetch("http://127.0.0.1:" + PORT + "/json/version").then((r) => r.json()).catch(() => null);
  }
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let nextId = 1;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    } else if (msg.method) listeners.forEach((l) => l(msg));
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });

  const manifestName = JSON.parse(readFileSync(join(extensionDir, "manifest.json"), "utf8")).name;
  let worker = null;
  for (let i = 0; i < 40 && !worker; i++) {
    const { targetInfos } = await send("Target.getTargets");
    for (const t of targetInfos) {
      if (t.type !== "service_worker" || !t.url.startsWith("chrome-extension://")) continue;
      const { sessionId } = await send("Target.attachToTarget", { targetId: t.targetId, flatten: true });
      const named = await send("Runtime.evaluate", { expression: "chrome.runtime.getManifest().name", returnByValue: true }, sessionId);
      await send("Target.detachFromTarget", { sessionId });
      if (named.result && named.result.value === manifestName) worker = t;
    }
    if (!worker) await sleep(250);
  }
  check("extension service worker starts", "worker target", !!worker, worker ? worker.url : "none");
  const optionsUrl = worker.url.replace(/background\.js$/, "options.html");
  const { targetId: optionsTarget } = await send("Target.createTarget", { url: optionsUrl });
  const { sessionId: sw } = await send("Target.attachToTarget", { targetId: optionsTarget, flatten: true });
  await sleep(1000);
  const saved = await send(
    "Runtime.evaluate",
    {
      expression:
        "chrome.storage.local.set({geminiKey: " +
        JSON.stringify(process.env.GEMINI_API_KEY || "") +
        "}).then(() => chrome.storage.local.get('geminiKey')).then((o) => !!o.geminiKey)",
      awaitPromise: true,
      returnByValue: true,
    },
    sw
  );
  const keyStored = saved.result && saved.result.value === true;
  check(
    "test key stored in the extension",
    "true",
    keyStored,
    keyStored ? "true" : saved.exceptionDetails ? String(saved.exceptionDetails.exception && saved.exceptionDetails.exception.description).slice(0, 160) : String(saved.result && saved.result.value)
  );

  const { targetId } = await send("Target.createTarget", { url: "about:blank", newWindow: true });
  const { sessionId: s } = await send("Target.attachToTarget", { targetId, flatten: true });
  listeners.push((msg) => {
    if (msg.method === "Fetch.requestPaused" && msg.sessionId === s) {
      send("Fetch.fulfillRequest", {
        requestId: msg.params.requestId,
        responseCode: 200,
        responseHeaders: [{ name: "Content-Type", value: "text/html; charset=utf-8" }],
        body: Buffer.from(page).toString("base64"),
      }, s);
    }
  });
  await send("Fetch.enable", { patterns: [{ urlPattern: "https://play.geforcenow.com/*" }] }, s);
  await send("Page.enable", {}, s);
  await send("Browser.grantPermissions", { origin: "https://play.geforcenow.com", permissions: ["keyboardLock"] }).catch((e) => console.log("keyboard lock permission: " + e.message));
  await send("Page.navigate", { url: "https://play.geforcenow.com/mall/" }, s);
  await sleep(3000);
  await send("Target.activateTarget", { targetId });
  const evaluate = async (expression, extra = {}) =>
    (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, ...extra }, s)).result.value;

  await evaluate("document.getElementById('fullscreen-container').requestFullscreen().then(() => 'ok', (e) => e.name)", { userGesture: true });
  const keyboardLock = await evaluate("navigator.keyboard.lock().then(() => 'locked', (e) => e.name)", { userGesture: true });
  console.log("keyboard lock (as GeForce NOW does): " + keyboardLock);
  await sleep(1000);
  const fs = await evaluate("document.fullscreenElement && document.fullscreenElement.id");
  check("page is fullscreen", "fullscreen-container", fs === "fullscreen-container", String(fs));
  await evaluate("document.getElementById('remote-video').requestPointerLock()", { userGesture: true });
  await sleep(500);

  const key = { key: "F9", code: "F9", windowsVirtualKeyCode: 120, nativeVirtualKeyCode: 120 };
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...key }, s);
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...key }, s);
  const started = Date.now();
  await sleep(300);
  const reading = await evaluate("(document.querySelector('[popover]') || {}).textContent || ''");
  check("panel says it is reading right after F9", "Reading item...", reading.startsWith("Reading item"), reading.slice(0, 40));

  let text = reading;
  while (Date.now() - started < 45000 && (text.startsWith("Reading item") || !text)) {
    await sleep(500);
    text = await evaluate("(document.querySelector('[popover]') || {}).textContent || ''");
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  check(
    "F9 on a rare lands in the edit view with the hint and a Search button, and shows no search result",
    "Spirit Fang, Pick the mods you want, Search, no listed",
    /Spirit Fang/.test(text) && /Pick the mods you want, then press Enter or Search/.test(text) && /Search/.test(text) && !/Search again/.test(text) && !/\d listed|No listings found|Results from/.test(text) && !/Price check failed/.test(text),
    text.slice(0, 300) + " (" + seconds + " s)"
  );
  const searchHits = await send(
    "Runtime.evaluate",
    { expression: "chrome.storage.session.get('tradeBudget').then((o) => (((o.tradeBudget || {}).search || {}).hits || []).length)", awaitPromise: true, returnByValue: true },
    sw
  );
  check("F9 on a rare spends no trade search budget", "0", searchHits.result.value === 0, String(searchHits.result.value));
  const open = await evaluate("document.querySelector('[popover]').matches(':popover-open')");
  check("panel is in the top layer", "true", open === true, String(open));
  const stillFs = await evaluate("document.fullscreenElement && document.fullscreenElement.id");
  check("still fullscreen after the check", "fullscreen-container", stillFs === "fullscreen-container", String(stillFs));
  const gameKeys = await evaluate("window.gameKeys.join(',')");
  check("game page never saw F9", "no F9", !gameKeys.includes("F9"), gameKeys || "(none)");
  const autoEdit = await evaluate("[String(document.pointerLockElement && document.pointerLockElement.id), (document.querySelector('[popover]') || {}).style.pointerEvents, document.querySelectorAll('[data-mod-bound]').length > 0].join(' | ')");
  check("F9 opens the edit view by itself and frees the mouse", "null | auto | true", autoEdit === "null | auto | true", autoEdit);

  const shot = await send("Page.captureScreenshot", { format: "png" }, s);
  writeFileSync(shotPath, Buffer.from(shot.data, "base64"));

  const esc = { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 53 };
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...esc }, s);
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...esc }, s);
  await sleep(300);
  const hidden = await evaluate("[document.querySelector('[popover]').style.display, String(document.pointerLockElement && document.pointerLockElement.id), window.gameKeys.join(',') || 'none'].join(' | ')");
  check("Esc closes the open panel, gives the mouse back and the game does not get it", "none | remote-video | none", hidden === "none | remote-video | none", hidden);
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...esc }, s);
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...esc }, s);
  await sleep(300);
  const escPassed = await evaluate("window.gameKeys.join(',') || 'none'");
  check("Esc with the panel closed goes to the game", "Escape", escPassed === "Escape", escPassed);
  await evaluate("window.gameKeys = []");

  const popover = "document.querySelector('[popover]')";
  const keyPress = async (k, modifiers = 0) => {
    await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...k, modifiers }, s);
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...k, modifiers }, s);
  };
  const clickAt = async (selector) => {
    const box = await evaluate("(() => { const r = document.querySelector(" + JSON.stringify(selector) + ").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 }, s);
    }
  };

  await keyPress(key, 1);
  await sleep(500);
  const freed = await evaluate("[String(document.pointerLockElement && document.pointerLockElement.id), " + popover + ".style.pointerEvents, " + popover + ".style.display, document.querySelectorAll('[data-mod-toggle]').length > 0, document.querySelectorAll('[data-mod-bound]').length > 0].join(' | ')");
  check("Option+F9 brings the result back with editable mods and frees the mouse", "null | auto | block | true | true", freed === "null | auto | block | true | true", freed);

  const lastToggle = await evaluate("[...document.querySelectorAll('[data-mod-toggle]')].pop().dataset.modToggle");
  await clickAt("[data-mod-toggle='" + lastToggle + "']");
  await sleep(300);
  const dimmed = await evaluate("document.querySelector(\"[data-mod-bound='" + lastToggle + "']\").style.opacity");
  check("a click on a mod that is off by default turns it on", "1", dimmed === "1", dimmed);

  const firstBound = await evaluate("document.querySelector('[data-mod-bound]').dataset.modBound");
  const input = "[data-mod-bound='" + firstBound + "']";
  await clickAt(input);
  await evaluate("document.querySelector(" + JSON.stringify(input) + ").select()");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "1", code: "Digit1", text: "1", windowsVirtualKeyCode: 49, nativeVirtualKeyCode: 49 }, s);
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "1", code: "Digit1", windowsVirtualKeyCode: 49, nativeVirtualKeyCode: 49 }, s);
  await sleep(200);
  const typed = await evaluate("document.querySelector(" + JSON.stringify(input) + ").value + ' | game keys ' + (window.gameKeys.join(',') || 'none')");
  check("typing a bound fills the field and the game gets no key", "1 | game keys none", typed === "1 | game keys none", typed);

  const searchStarted = Date.now();
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }, s);
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }, s);
  let edited = "";
  while (Date.now() - searchStarted < 30000) {
    await sleep(500);
    edited = await evaluate(popover + ".textContent");
    if (!edited.includes("Searching...")) break;
  }
  const editedOk = /\d+ filters? on, all required/.test(edited) && /\d listed|No listings found/.test(edited) && !/Search failed|Gemini \d/.test(edited);
  check("the first Enter runs the search with the edits and without Gemini", "N filters on ... listed, no Gemini timing", editedOk, edited.slice(0, 260) + " (" + ((Date.now() - searchStarted) / 1000).toFixed(1) + " s)");
  const stillOff = await evaluate("document.querySelector(\"[data-mod-bound='" + lastToggle + "']\").style.opacity + ' | ' + document.querySelector(" + JSON.stringify(input) + ").value");
  check("the new result keeps the edits", "1 | 1", stillOff === "1 | 1", stillOff);
  await clickAt("[data-mod-toggle='" + lastToggle + "']");
  await sleep(300);
  const enterStarted = Date.now();
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }, s);
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }, s);
  let afterToggle = "";
  while (Date.now() - enterStarted < 30000) {
    await sleep(500);
    afterToggle = await evaluate(popover + ".textContent");
    if (!afterToggle.includes("Searching...")) break;
  }
  const enterKeys = await evaluate("window.gameKeys.join(',') || 'none'");
  check("Enter after a toggle searches with the mod off and never reaches the game", "2 filters on | none", /2 filters on, all required/.test(afterToggle) + " | " + enterKeys === "true | none", (afterToggle.match(/\d+ filters? on[^,]*/) || ["no filters line"])[0] + " | " + enterKeys);
  const clicks = await evaluate("window.gameClicks + ' | lock ' + String(document.pointerLockElement && document.pointerLockElement.id)");
  check("clicks in edit mode never reach the game", "0 | lock null", clicks === "0 | lock null", clicks);

  await keyPress({ key: "w", code: "KeyW", text: "w", windowsVirtualKeyCode: 87, nativeVirtualKeyCode: 13 });
  await sleep(200);
  const letterKeys = await evaluate("window.gameKeys.join(',') || 'none'");
  check("a letter key in edit mode with no field focused never reaches the game", "none", letterKeys === "none", letterKeys);

  const scopeText = () => evaluate("document.querySelector('[data-scope-toggle]').textContent");
  const scopeBefore = await scopeText();
  await clickAt("[data-scope-toggle]");
  await sleep(300);
  const scopeExact = await scopeText();
  await clickAt("[data-scope-toggle]");
  await sleep(300);
  const scopeBack = await scopeText();
  const scopeFlow = [scopeBefore, scopeExact, scopeBack].join(" -> ");
  check("a click on the name bar switches between the category and the base type", "Category: Two-Handed Sword -> Holy Longsword -> Category: Two-Handed Sword", scopeFlow === "Category: Two-Handed Sword -> Holy Longsword -> Category: Two-Handed Sword", scopeFlow);

  const corruptedText = () => evaluate("document.querySelector('[data-corrupted-toggle]').textContent");
  const corruptedFlow = [await corruptedText()];
  await clickAt("[data-corrupted-toggle]");
  await sleep(300);
  corruptedFlow.push(await corruptedText());
  await clickAt("[data-corrupted-toggle]");
  await sleep(300);
  corruptedFlow.push(await corruptedText());
  check("a click on the corrupted chip switches it and back", "Not Corrupted -> Corrupted -> Not Corrupted", corruptedFlow.join(" -> ") === "Not Corrupted -> Corrupted -> Not Corrupted", corruptedFlow.join(" -> "));

  const controlKey = await evaluate("document.querySelector('[data-control-toggle]').dataset.controlToggle");
  const controlInput = "[data-control-value='" + controlKey + "']";
  const controlOpacity = () => evaluate("document.querySelector(" + JSON.stringify(controlInput) + ").style.opacity");
  const controlFlow = [await controlOpacity()];
  await clickAt("[data-control-toggle='" + controlKey + "']");
  await sleep(300);
  controlFlow.push(await controlOpacity());
  await clickAt("[data-control-toggle='" + controlKey + "']");
  await sleep(300);
  controlFlow.push(await controlOpacity());
  const flipped = controlFlow[0] === controlFlow[2] && ["1", "0.55"].includes(controlFlow[0]) && ["1", "0.55"].includes(controlFlow[1]) && controlFlow[0] !== controlFlow[1];
  check("a click on a filter chip label switches it and back (" + controlKey + ")", "a -> b -> a with on 1 and off 0.55", flipped, controlFlow.join(" -> "));

  const controlBefore = await evaluate("document.querySelector(" + JSON.stringify(controlInput) + ").value");
  await clickAt(controlInput);
  await evaluate("document.querySelector(" + JSON.stringify(controlInput) + ").select()");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "7", code: "Digit7", text: "7", windowsVirtualKeyCode: 55, nativeVirtualKeyCode: 55 }, s);
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "7", code: "Digit7", windowsVirtualKeyCode: 55, nativeVirtualKeyCode: 55 }, s);
  await sleep(200);
  const controlTyped = await evaluate("document.querySelector(" + JSON.stringify(controlInput) + ").value + ' | game keys ' + (window.gameKeys.join(',') || 'none') + ' | clicks ' + window.gameClicks");
  check("typing in a filter chip fills it and the game gets no key or click", "7 | game keys none | clicks 0", controlTyped === "7 | game keys none | clicks 0", controlTyped);
  await evaluate("document.querySelector(" + JSON.stringify(controlInput) + ").value = " + JSON.stringify(controlBefore));

  const tradeTabs = async () => (await send("Target.getTargets")).targetInfos.filter((t) => t.type === "page" && t.url.includes("/trade2/search/poe2/"));
  const filterCount = (url) => {
    const q = JSON.parse(new URL(url).searchParams.get("q"));
    return (q.query.stats || []).reduce((n, g) => n + g.filters.length, 0);
  };
  const inTab = async (session, expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, session)).result.value;
  const optionsActiveBefore = await inTab(sw, "chrome.tabs.getCurrent().then((t) => t.active)");
  await clickAt("[data-mod-toggle='" + lastToggle + "']");
  await sleep(200);
  await clickAt("[data-action='trade']");
  await clickAt("[data-action='trade']");
  await sleep(1500);
  const firstTabs = await tradeTabs();
  await clickAt("[data-mod-toggle='" + lastToggle + "']");
  await sleep(200);
  await clickAt("[data-action='trade']");
  await sleep(1500);
  const tabs = await tradeTabs();
  const newest = tabs.find((t) => !firstTabs.some((f) => f.targetId === t.targetId));
  const firstUrl = firstTabs.length === 1 ? firstTabs[0].url : "";
  const opened = firstUrl && newest
    ? [firstUrl.includes('"min":1') || firstUrl.includes('"max":1') || decodeURIComponent(firstUrl).includes('"min":1') || decodeURIComponent(firstUrl).includes('"max":1'), filterCount(newest.url) < filterCount(firstUrl)].join(" | ")
    : "tabs " + firstTabs.length + " then " + tabs.length;
  check("Open in trade opens one tab per click burst with the on-screen filters (typed bound, mod on then off)", "true | true", opened === "true | true", opened);
  const windowOf = async (id) => (await send("Browser.getWindowForTarget", { targetId: id })).windowId;
  const gameWindow = await windowOf(targetId);
  const otherWindow = await windowOf(optionsTarget);
  const optionsActiveAfter = await inTab(sw, "chrome.tabs.getCurrent().then((t) => t.active)");
  const placed = newest ? [otherWindow !== gameWindow, (await windowOf(newest.targetId)) === otherWindow, optionsActiveBefore === true && optionsActiveAfter === false].join(" | ") : "no tab";
  const stayed = await evaluate("[String(document.fullscreenElement && document.fullscreenElement.id), document.visibilityState, document.hasFocus(), document.querySelectorAll('[data-mod-bound]').length > 0, " + popover + ".textContent.includes('Opened in your other browser window'), window.gameClicks].join(' | ')");
  check("with a second window open the trade tab goes there as the selected tab and the game stays fullscreen, visible and focused in edit mode", "true | true | true | fullscreen-container | visible | true | true | true | 0", placed + " | " + stayed === "true | true | true | fullscreen-container | visible | true | true | true | 0", placed + " | " + stayed);
  console.log("trade link: " + decodeURIComponent(firstUrl).slice(0, 400));
  for (const t of tabs) await send("Target.closeTarget", { targetId: t.targetId });
  await sleep(1000);
  await clickAt("[data-mod-toggle='0']");

  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }, s);
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }, s);
  await sleep(100);
  const midSearch = await evaluate(popover + ".textContent.includes('Searching...')");
  await clickAt("[data-action='done']");
  await sleep(500);
  const doneMid = await evaluate("[String(document.pointerLockElement && document.pointerLockElement.id), " + popover + ".style.pointerEvents].join(' | ')");
  check("Done works while a search is running", "true | remote-video | none", midSearch + " | " + doneMid === "true | remote-video | none", midSearch + " | " + doneMid);
  await sleep(8000);
  const afterStale = await evaluate(popover + ".style.display + ' | ' + " + popover + ".style.pointerEvents");
  check("the cancelled search does not bring the panel back", "none | none", afterStale === "none | none", afterStale);

  await keyPress(key, 1);
  await sleep(500);
  await clickAt("[data-mod-toggle='" + lastToggle + "']");
  await sleep(300);
  const reentered = await evaluate("document.querySelector(\"[data-mod-bound='" + lastToggle + "']\").style.opacity");
  check("edit mode answers clicks again after a cancelled search", "1", reentered === "1", reentered);

  await clickAt("[data-action='done']");
  await sleep(500);
  const back = await evaluate("[String(document.pointerLockElement && document.pointerLockElement.id), " + popover + ".style.pointerEvents, " + popover + ".style.display].join(' | ')");
  check("Done gives the mouse back and closes the panel", "remote-video | none | none", back === "remote-video | none | none", back);

  await keyPress(key, 1);
  await sleep(500);
  const reopened = await evaluate(popover + ".style.display + ' | ' + document.querySelectorAll('[data-mod-bound]').length");
  await keyPress(key, 1);
  await sleep(500);
  const toggledShut = await evaluate("[String(document.pointerLockElement && document.pointerLockElement.id), " + popover + ".style.display, window.gameKeys.join(',') || 'none'].join(' | ')");
  check("Option+F9 after Done reopens the edit view, and Option+F9 again closes it and gives the mouse back", "block | edit view | remote-video | none | none", reopened.startsWith("block | ") && !reopened.endsWith(" | 0") && toggledShut === "remote-video | none | none", reopened + " | " + toggledShut);
  await keyPress(key, 1);
  await sleep(500);

  const rebound = await send(
    "Runtime.evaluate",
    { expression: "chrome.storage.local.set({ keys: { hide: { code: 'F8' } } }).then(() => true)", awaitPromise: true, returnByValue: true },
    sw
  );
  await sleep(300);
  const f8 = { key: "F8", code: "F8", windowsVirtualKeyCode: 119, nativeVirtualKeyCode: 119 };
  await keyPress(f8);
  await sleep(300);
  const customHide = await evaluate(popover + ".style.display + ' | game keys ' + (window.gameKeys.join(',') || 'none')");
  check("a shortcut changed in the options works at once", "none | game keys none", rebound.result.value === true && customHide === "none | game keys none", customHide);
  await keyPress(key, 8);
  await sleep(300);
  const shiftF9 = await evaluate("window.gameKeys.join(',') || 'none'");
  check("Shift+F9, no longer a shortcut, goes to the game", "F9", shiftF9 === "F9", shiftF9);

  await send("Browser.setWindowBounds", { windowId: otherWindow, bounds: { windowState: "minimized" } });
  await sleep(1000);
  await keyPress(key, 1);
  await sleep(500);
  await clickAt("[data-action='trade']");
  await sleep(1500);
  const minTabs = await tradeTabs();
  const minPlaced = minTabs.length === 1 ? String((await windowOf(minTabs[0].targetId)) === gameWindow) : "tabs " + minTabs.length;
  const minStayed = await evaluate("[document.visibilityState, " + popover + ".textContent.includes('Opened in a new tab next to the game')].join(' | ')");
  check("a minimized second window is skipped and the trade tab opens behind the game", "true | visible | true", minPlaced + " | " + minStayed === "true | visible | true", minPlaced + " | " + minStayed);
  for (const t of minTabs) await send("Target.closeTarget", { targetId: t.targetId });

  const pages = (await send("Target.getTargets")).targetInfos.filter((t) => t.type === "page");
  for (const t of pages) {
    const w = await windowOf(t.targetId).catch(() => gameWindow);
    if (w !== gameWindow) await send("Target.closeTarget", { targetId: t.targetId }).catch(() => {});
  }
  const { targetId: neighbor } = await send("Target.createTarget", { url: optionsUrl, background: true });
  const { sessionId: ns } = await send("Target.attachToTarget", { targetId: neighbor, flatten: true });
  await sleep(1000);
  await clickAt("[data-action='trade']");
  await sleep(1500);
  const sameTabs = await tradeTabs();
  const sameWindow = sameTabs.length === 1 ? String((await windowOf(sameTabs[0].targetId)) === gameWindow) : "tabs " + sameTabs.length;
  const order = await inTab(ns, "chrome.tabs.getCurrent().then((me) => chrome.tabs.query({ windowId: me.windowId }).then((ts) => { ts.sort((a, b) => a.index - b.index); return [ts.length, ts[2] && ts[2].id === me.id, !!ts[1] && !ts[1].active && ts[1].openerTabId === ts[0].id, ts[0].active].join(' | '); }))");
  const sameStayed = await evaluate("[String(document.fullscreenElement && document.fullscreenElement.id), document.visibilityState, document.hasFocus(), " + popover + ".textContent.includes('Opened in a new tab next to the game')].join(' | ')");
  const sameResult = [sameWindow, order, sameStayed].join(" | ");
  check("with one window the trade tab opens right after the game as a background tab, and the game stays fullscreen, visible and focused", "true | 3 | true | true | true | fullscreen-container | visible | true | true", sameResult === "true | 3 | true | true | true | fullscreen-container | visible | true | true", sameResult);
  ws.close();
} finally {
  chrome.kill();
  await sleep(1000);
  rmSync(profile, { recursive: true, force: true });
  const failed = results.filter((r) => !r.ok).length;
  console.log(failed ? failed + " FAILED" : "ALL PASSED");
  process.exitCode = failed ? 1 : 0;
}
