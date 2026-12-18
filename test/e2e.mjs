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

  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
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
  await send("Page.navigate", { url: "https://play.geforcenow.com/mall/" }, s);
  await sleep(3000);
  await send("Target.activateTarget", { targetId });
  const evaluate = async (expression, extra = {}) =>
    (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, ...extra }, s)).result.value;

  await evaluate("document.getElementById('fullscreen-container').requestFullscreen().then(() => 'ok', (e) => e.name)", { userGesture: true });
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
    "panel shows a result, not an error",
    "Spirit Fang ... N listed",
    /Spirit Fang/.test(text) && /\d listed|No listings found/.test(text) && !/Price check failed/.test(text),
    text.slice(0, 300) + " (" + seconds + " s)"
  );
  const open = await evaluate("document.querySelector('[popover]').matches(':popover-open')");
  check("panel is in the top layer", "true", open === true, String(open));
  const stillFs = await evaluate("document.fullscreenElement && document.fullscreenElement.id");
  check("still fullscreen after the check", "fullscreen-container", stillFs === "fullscreen-container", String(stillFs));
  const gameKeys = await evaluate("window.gameKeys.join(',')");
  check("game page never saw F9", "no F9", !gameKeys.includes("F9"), gameKeys || "(none)");

  const shot = await send("Page.captureScreenshot", { format: "png" }, s);
  writeFileSync(shotPath, Buffer.from(shot.data, "base64"));

  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...key, modifiers: 8 }, s);
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...key, modifiers: 8 }, s);
  await sleep(300);
  const hidden = await evaluate("document.querySelector('[popover]').style.display");
  check("Shift+F9 hides the panel", "none", hidden === "none", hidden);

  const f7 = { key: "F7", code: "F7", windowsVirtualKeyCode: 118, nativeVirtualKeyCode: 118 };
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...f7 }, s);
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...f7 }, s);
  await sleep(300);
  const keyTest = await evaluate("document.querySelector('[popover]').style.display + ' ' + document.querySelector('[popover]').textContent");
  check("F7 shows the key test", "block Key test ... F7", /^block Key testReached the extension:[^N]* F7(,|Not|$)/.test(keyTest), keyTest.slice(0, 90));
  const f7Keys = await evaluate("window.gameKeys.join(',')");
  check("the game does not see F7 during the key test", "no F7", !f7Keys.includes("F7"), f7Keys || "(none)");

  const zero = { key: "0", code: "Digit0", windowsVirtualKeyCode: 48, nativeVirtualKeyCode: 48, modifiers: 1 };
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...zero }, s);
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...zero }, s);
  await sleep(500);
  const freed = await evaluate("[String(document.pointerLockElement && document.pointerLockElement.id), document.querySelector('[popover]').style.pointerEvents, document.querySelector('[popover]').textContent.slice(0, 10)].join(' | ')");
  check("Option+0 frees the mouse and makes the panel clickable", "null | auto | Mouse free", freed === "null | auto | Mouse free", freed);

  const box = await evaluate("(() => { const r = document.querySelector('[data-click-test]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
    await send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 }, s);
  }
  await sleep(300);
  const clicked = await evaluate("document.querySelector('[popover]').textContent.includes('1 click reached the panel') + ' | game clicks ' + window.gameClicks + ' | lock ' + String(document.pointerLockElement && document.pointerLockElement.id)");
  check("a click on the panel reaches it and not the game", "true | game clicks 0 | lock null", clicked === "true | game clicks 0 | lock null", clicked);

  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...key, modifiers: 1 }, s);
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...key, modifiers: 1 }, s);
  await sleep(500);
  const back = await evaluate("[String(document.pointerLockElement && document.pointerLockElement.id), document.querySelector('[popover]').style.pointerEvents, document.querySelector('[popover]').style.display].join(' | ')");
  check("Option+F9 again gives the mouse back to the game", "remote-video | none | none", back === "remote-video | none | none", back);
  const finalKeys = await evaluate("window.gameKeys.join(',')");
  check("game never saw any F9", "no F9", !finalKeys.includes("F9"), finalKeys || "(none)");
  ws.close();
} finally {
  chrome.kill();
  await sleep(1000);
  rmSync(profile, { recursive: true, force: true });
  const failed = results.filter((r) => !r.ok).length;
  console.log(failed ? failed + " FAILED" : "ALL PASSED");
  process.exitCode = failed ? 1 : 0;
}
