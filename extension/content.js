(() => {
  const HOTKEY = "F9";
  const MAX_FRAME_WIDTH = 1600;
  const JPEG_QUALITY = 0.88;
  const HIDE_AFTER_MS = 40000;

  let panel = null;
  let hideTimer = null;
  let busy = false;
  let checks = 0;
  let captureMs = null;
  const KEY_TEST_CODES = ["F6", "F7", "F10"];
  const KEY_TEST_EXPECTED = ["F6", "F7", "Shift+F7", "F10", "Option+1"];
  const keysSeen = new Set();
  let clickMode = false;
  let lockedElement = null;
  let panelClicks = 0;
  let relockedByPage = false;
  let clickStatus = null;

  function findVideo() {
    let best = null;
    let bestArea = 0;
    for (const v of document.querySelectorAll("video")) {
      const r = v.getBoundingClientRect();
      if (v.videoWidth > 0 && r.width * r.height > bestArea) {
        best = v;
        bestArea = r.width * r.height;
      }
    }
    return best;
  }

  function grabJpegBase64(video) {
    const scale = Math.min(1, MAX_FRAME_WIDTH / video.videoWidth);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", JPEG_QUALITY).split(",")[1];
  }

  const SERIF = '"Iowan Old Style", Palatino, "Palatino Linotype", "Book Antiqua", Georgia, serif';
  const SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  const INK = "#e8dfcb";
  const MUTED = "#a99f8b";
  const FAINT = "#8a8171";
  const GOLD = "#c4a470";
  const MOD = "#a9adff";
  const ERROR = "#ff8f7d";
  const RARITY = {
    unique: "#d4894a",
    rare: "#f3e37c",
    magic: "#9da2ff",
    currency: "#cfc19e",
    gem: "#52c6bb",
  };
  const NEUTRAL = "#ddd6c8";

  function alpha(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return "rgba(" + (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a + ")";
  }

  function el(style, ...children) {
    const node = document.createElement("div");
    Object.assign(node.style, style);
    for (const child of children) {
      if (child === null || child === undefined || child === false) continue;
      node.append(typeof child === "string" ? document.createTextNode(child) : child);
    }
    return node;
  }

  function ensurePanel() {
    if (panel && panel.isConnected) return panel;
    panel = document.createElement("div");
    if (typeof panel.showPopover === "function") panel.setAttribute("popover", "manual");
    Object.assign(panel.style, {
      position: "fixed",
      inset: "auto",
      top: "12px",
      left: "12px",
      margin: "0",
      zIndex: "2147483647",
      boxSizing: "border-box",
      width: "392px",
      maxHeight: "calc(100vh - 24px)",
      overflow: "hidden",
      padding: "0",
      border: "1px solid " + alpha(GOLD, 0.55),
      borderRadius: "4px",
      background: "rgba(12,10,8,0.95)",
      color: INK,
      font: "13px/1.4 " + SANS,
      textAlign: "left",
      letterSpacing: "normal",
      textTransform: "none",
      overflowWrap: "anywhere",
      webkitFontSmoothing: "antialiased",
      pointerEvents: "none",
      boxShadow: "0 0 0 1px rgba(0,0,0,0.7), 0 10px 30px rgba(0,0,0,0.55)",
    });
    (document.body || document.documentElement).appendChild(panel);
    return panel;
  }

  function hostFor() {
    const fs = document.fullscreenElement;
    const canHold = fs && !(fs instanceof HTMLVideoElement || fs instanceof HTMLCanvasElement || fs instanceof HTMLIFrameElement);
    return canHold ? fs : document.body || document.documentElement;
  }

  function show(children, sticky) {
    const p = ensurePanel();
    const host = hostFor();
    if (p.parentNode !== host) {
      if (p.matches(":popover-open")) p.hidePopover();
      host.appendChild(p);
    }
    p.replaceChildren(...children);
    p.style.display = "block";
    if (typeof p.showPopover === "function") {
      try {
        if (p.matches(":popover-open")) p.hidePopover();
        p.showPopover();
      } catch {
        p.removeAttribute("popover");
      }
    }
    clearTimeout(hideTimer);
    if (!sticky) hideTimer = setTimeout(hide, HIDE_AFTER_MS);
  }

  function hide() {
    clearTimeout(hideTimer);
    if (!panel) return;
    if (panel.matches(":popover-open")) panel.hidePopover();
    panel.style.display = "none";
  }

  function isShown() {
    return panel && panel.style.display !== "none" && panel.isConnected;
  }

  function header(lines, color) {
    return el(
      {
        padding: "8px 14px 7px",
        textAlign: "center",
        fontFamily: SERIF,
        fontVariantCaps: "small-caps",
        fontWeight: "600",
        fontSize: "18px",
        lineHeight: "1.2",
        letterSpacing: "0.03em",
        color,
        textWrap: "balance",
        background: "linear-gradient(180deg, " + alpha(color, 0.2) + ", " + alpha(color, 0.06) + ")",
        borderBottom: "1px solid " + alpha(color, 0.45),
        boxShadow: "inset 0 1px 0 " + alpha(color, 0.18),
      },
      ...lines.map((text) => el({}, text))
    );
  }

  function rule() {
    return el({
      height: "1px",
      margin: "8px 24px",
      background: "linear-gradient(90deg, transparent, " + alpha(GOLD, 0.45) + ", transparent)",
    });
  }

  function footer(text) {
    return el(
      {
        marginTop: "10px",
        padding: "6px 12px 7px",
        borderTop: "1px solid " + alpha(GOLD, 0.18),
        textAlign: "center",
        fontSize: "11.5px",
        color: FAINT,
        fontVariantNumeric: "tabular-nums",
      },
      text
    );
  }

  function amountText(n) {
    return Number(n).toLocaleString("en-GB", { maximumFractionDigits: 2 });
  }

  function priceText(n) {
    const digits = n >= 10 ? 0 : n >= 1 ? 1 : 2;
    return Number(n).toLocaleString("en-GB", { maximumFractionDigits: digits });
  }

  function errorPanel(title, detail, message, version) {
    return [
      header([title], ERROR),
      el({ padding: "10px 16px 0", textWrap: "pretty" }, detail && el({ color: MUTED, fontSize: "12px", marginBottom: "4px" }, detail), message),
      footer((version ? "v" + version + " · " : "") + "Shift+F9 hides"),
    ];
  }

  function readingPanel() {
    const bar = el({
      position: "absolute",
      top: "0",
      left: "0",
      width: "30%",
      height: "100%",
      background: "linear-gradient(90deg, transparent, " + GOLD + ", transparent)",
    });
    const track = el(
      { position: "relative", height: "2px", margin: "0 0 10px", overflow: "hidden", background: alpha(GOLD, 0.15) },
      bar
    );
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      bar.animate([{ transform: "translateX(-100%)" }, { transform: "translateX(340%)" }], {
        duration: 1600,
        iterations: Infinity,
        easing: "cubic-bezier(0.45, 0, 0.55, 1)",
      });
    }
    const top = header(["Reading item..."], NEUTRAL);
    top.style.borderBottom = "0";
    return [
      top,
      track,
      el({ padding: "0 16px", textAlign: "center", color: MUTED, fontSize: "12.5px" }, "Gemini, then the trade site. Usually 5 to 20 s."),
      footer("Shift+F9 hides"),
    ];
  }

  function modLine(mod) {
    if (!mod.used) return el({ maxWidth: "100%", padding: "1px 8px", boxSizing: "border-box", color: "#77748a", textWrap: "balance" }, mod.line);
    const label = document.createElement("span");
    Object.assign(label.style, {
      padding: "1px 8px",
      borderRadius: "2px",
      color: MOD,
      background: alpha(MOD, 0.12),
      boxShadow: "inset 0 0 0 1px " + alpha(MOD, 0.32),
      boxDecorationBreak: "clone",
      webkitBoxDecorationBreak: "clone",
    });
    label.textContent = mod.line;
    return el({ maxWidth: "100%", lineHeight: "1.5", textWrap: "balance" }, label);
  }

  const RELIABILITY = { high: "High confidence", medium: "Medium confidence", low: "Low confidence" };

  function estimate(e) {
    const label = (text) => el({ fontFamily: SERIF, fontVariantCaps: "small-caps", fontSize: "14px", letterSpacing: "0.04em", color: MUTED }, text);
    const big = (text) => el({ fontSize: "21px", fontWeight: "600", color: INK, fontVariantNumeric: "tabular-nums" }, text);
    const note = (text) => el({ fontSize: "12px", color: MUTED, fontVariantNumeric: "tabular-nums" }, text);
    if (e.mode === "cheapest") {
      return el({}, label("Cheapest listing"), big(amountText(e.value) + " " + e.unit), note("No currency rates, so no median"));
    }
    const sample = e.sampleSize === 1 ? "the cheapest listing" : "the " + e.sampleSize + " cheapest listings";
    return el(
      {},
      label("Estimated value"),
      big("≈ " + priceText(e.value) + " " + e.unit),
      note(
        (e.sampleSize === 1 ? "From " : "Median of ") +
          sample +
          (e.dropped ? ", " + e.dropped + " far cheaper skipped" : "") +
          (e.mode === "converted" ? ", converted by poe.ninja rates" : "")
      ),
      e.sampleSize > 1 && note("Range: " + priceText(e.low) + " to " + priceText(e.high) + " " + e.unit),
      note(RELIABILITY[e.reliability] + " · asking prices, not sales")
    );
  }

  function listingRows(listings, unit) {
    const columns = { display: "grid", gridTemplateColumns: "64px 1fr 88px 52px", columnGap: "6px", padding: "2px 10px" };
    const head = el(
      { ...columns, fontFamily: SERIF, fontVariantCaps: "small-caps", fontSize: "13px", letterSpacing: "0.04em", color: MUTED, borderBottom: "1px solid " + alpha(GOLD, 0.2) },
      el({ gridColumn: "1 / 3" }, "Price"),
      el({ textAlign: "right", whiteSpace: "nowrap" }, unit ? "In " + unit : ""),
      el({ textAlign: "right" }, "Listed")
    );
    const rows = listings.map((l, i) =>
      el(
        { ...columns, fontVariantNumeric: "tabular-nums", background: i % 2 ? "transparent" : "rgba(255,240,210,0.035)" },
        el({ textAlign: "right", color: INK, fontWeight: "600" }, amountText(l.amount)),
        el({ color: INK, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, l.currency),
        el({ textAlign: "right", color: MUTED }, unit && Number.isFinite(l.converted) ? (l.currency === unit ? "" : "≈ ") + priceText(l.converted) : ""),
        el({ textAlign: "right", color: MUTED }, l.age)
      )
    );
    return [head, ...rows];
  }

  function timingText(ms, captureMs) {
    const s = (n) => (n / 1000).toFixed(1);
    const parts = [["capture", captureMs], ["data", ms.data], ["Gemini", ms.gemini], ["search", ms.search], ["fetch", ms.fetch], ["rates", ms.rates]]
      .filter(([, n]) => n !== undefined && n !== null)
      .map(([name, n]) => name + " " + s(n));
    return s(ms.total + (captureMs || 0)) + " s: " + parts.join(", ");
  }

  function renderResult(response) {
    if (!response) {
      return errorPanel("Price check failed", null, "No answer from the extension. Reload the GFN tab after updating it.");
    }
    if (!response.ok) {
      return errorPanel(
        "Price check failed",
        "Stage: " + response.stage + (response.status ? " · HTTP " + response.status : ""),
        response.message,
        response.version
      );
    }
    const r = response.result;
    const rarity = String(r.item.rarity || "").toLowerCase();
    const color = Object.hasOwn(RARITY, rarity) ? RARITY[rarity] : NEUTRAL;
    const titles = [r.item.name, r.item.base].filter((s, i, a) => s && a.indexOf(s) === i);
    const out = [header(titles.length ? titles : ["Item"], color)];

    const mods = r.mods || [];
    const spaced = mods.length > 0 || r.item.corrupted;
    const body = el(
      {
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "1px",
        padding: (spaced ? "10px" : "8px") + " 12px 0",
        textAlign: "center",
        fontFamily: SERIF,
        fontVariantCaps: "small-caps",
        fontSize: "15px",
        lineHeight: "1.25",
      },
      ...mods.map(modLine),
      r.item.corrupted && el({ color: "#e0584a", marginTop: mods.length ? "4px" : "0" }, "Corrupted"),
      el(
        { marginTop: spaced ? "6px" : "0", fontFamily: SANS, fontVariantCaps: "normal", fontSize: "12px", lineHeight: "1.35", color: FAINT, textWrap: "balance" },
        r.used.join(", ")
      )
    );
    out.push(body);

    if (r.listings.length === 0) {
      out.push(rule(), el({ textAlign: "center", color: INK }, "No listings found."));
    } else {
      out.push(
        el(
          {
            margin: "10px 12px 0",
            padding: "7px 10px 8px",
            textAlign: "center",
            lineHeight: "1.3",
            borderRadius: "2px",
            background: "rgba(255,240,210,0.045)",
            boxShadow: "inset 0 0 0 1px " + alpha(GOLD, 0.3),
          },
          estimate(r.estimate)
        ),
        el(
          { margin: "10px 12px 0" },
          el({ padding: "0 10px 3px", fontWeight: "600", color: INK, fontVariantNumeric: "tabular-nums" }, r.total.toLocaleString("en-GB") + " listed"),
          ...listingRows(r.listings, r.estimate && r.estimate.mode === "converted" ? r.estimate.unit : null)
        )
      );
    }
    out.push(
      el(
        { margin: "6px 16px 0", textAlign: "center", fontSize: "11.5px", color: FAINT, textWrap: "balance" },
        "Results from pathofexile.com/trade · " + r.league
      ),
      footer(timingText(r.ms, captureMs)),
      el(
        { padding: "0 12px 7px", textAlign: "center", fontSize: "11.5px", color: FAINT, fontVariantNumeric: "tabular-nums" },
        (r.tokens ? r.tokens + " tokens · " : "") + "v" + response.version + " · Shift+F9 hides"
      )
    );
    return out;
  }

  async function check() {
    const video = findVideo();
    if (!video) {
      show(errorPanel("Price check failed", null, "No game video found on this page."));
      return;
    }
    let jpegBase64;
    const captureStarted = performance.now();
    try {
      jpegBase64 = grabJpegBase64(video);
      captureMs = Math.round(performance.now() - captureStarted);
    } catch (err) {
      show(errorPanel("Price check failed", "Stage: capture", String(err && err.name ? err.name : err)));
      return;
    }
    busy = true;
    const generation = ++checks;
    show(readingPanel(), true);
    let response = null;
    try {
      response = await chrome.runtime.sendMessage({ type: "price-check", jpegBase64 });
    } catch (err) {
      response = { ok: false, version: "?", stage: "extension", message: String(err && err.message ? err.message : err) };
    } finally {
      busy = false;
    }
    if (generation === checks) show(renderResult(response));
  }

  function keyTestName(e) {
    if (KEY_TEST_CODES.includes(e.code)) return (e.shiftKey ? "Shift+" : "") + e.code;
    if (e.altKey && /^Digit[1-9]$/.test(e.code)) return "Option+" + e.code.slice(5);
    return null;
  }

  function keyTestPanel() {
    const missing = KEY_TEST_EXPECTED.filter((k) => !keysSeen.has(k));
    return [
      header(["Key test"], NEUTRAL),
      el({ padding: "8px 16px 0", textAlign: "center" }, "Reached the extension: " + [...keysSeen].join(", ")),
      el({ padding: "4px 16px 0", textAlign: "center", color: MUTED, fontSize: "12px" }, missing.length ? "Not seen yet: " + missing.join(", ") : "All test keys seen."),
      footer("These keys are kept from the game during the test · Shift+F9 hides"),
    ];
  }

  function clickTestPanel() {
    const button = el(
      {
        margin: "10px auto 0",
        width: "fit-content",
        padding: "6px 18px",
        border: "1px solid " + alpha(GOLD, 0.7),
        borderRadius: "3px",
        background: alpha(GOLD, 0.14),
        color: INK,
        fontWeight: "600",
        cursor: "pointer",
        userSelect: "none",
      },
      "Click me"
    );
    button.dataset.clickTest = "button";
    clickStatus = el({ padding: "8px 16px 0", textAlign: "center", color: MUTED, fontSize: "12.5px" }, clickStatusText());
    return [
      header(["Mouse free"], NEUTRAL),
      el({ padding: "8px 16px 0", textAlign: "center" }, "The game has let go of the mouse. Click the button below."),
      button,
      clickStatus,
      footer("Option+0 or Option+F9 gives the mouse back to the game"),
    ];
  }

  function clickStatusText() {
    const parts = [panelClicks === 1 ? "1 click reached the panel" : panelClicks + " clicks reached the panel"];
    if (relockedByPage) parts.push("the page took the mouse back on its own");
    return parts.join(" · ");
  }

  function enterClickMode() {
    clickMode = true;
    panelClicks = 0;
    relockedByPage = false;
    lockedElement = document.pointerLockElement;
    if (lockedElement) document.exitPointerLock();
    show(clickTestPanel(), true);
    panel.style.pointerEvents = "auto";
  }

  function leaveClickMode() {
    clickMode = false;
    panel.style.pointerEvents = "none";
    const target = lockedElement;
    lockedElement = null;
    hide();
    if (!target || !target.isConnected || document.pointerLockElement) return;
    Promise.resolve(target.requestPointerLock()).catch(() =>
      show(errorPanel("Mouse not returned", null, "Click the game once to give it the mouse back."))
    );
  }

  function onPanelPointer(e) {
    if (!clickMode || !panel || !panel.contains(e.target)) return;
    e.stopImmediatePropagation();
    if (e.type === "contextmenu" || e.type === "mousedown") e.preventDefault();
    if (e.type === "click" && e.target.closest("[data-click-test]")) {
      panelClicks++;
      clickStatus.textContent = clickStatusText();
    }
  }
  for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "contextmenu", "wheel"]) {
    addEventListener(type, onPanelPointer, { capture: true, passive: false });
  }
  document.addEventListener("pointerlockchange", () => {
    if (clickMode && document.pointerLockElement) {
      relockedByPage = true;
      if (clickStatus) clickStatus.textContent = clickStatusText();
    }
  });

  function onKey(e) {
    if (e.code === HOTKEY && e.type === "keydown" && !e.repeat) keysSeen.add((e.altKey ? "Option+" : "") + (e.shiftKey ? "Shift+" : "") + "F9");
    if (e.altKey && e.code === "Digit0") {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type === "keydown" && !e.repeat) clickMode ? leaveClickMode() : enterClickMode();
      return;
    }
    const testKey = e.code !== HOTKEY && !clickMode && keyTestName(e);
    if (testKey) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type === "keydown" && !e.repeat) {
        keysSeen.add(testKey);
        show(keyTestPanel());
      }
      return;
    }
    if (e.code !== HOTKEY) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type !== "keydown" || e.repeat) return;
    if (e.altKey) {
      clickMode ? leaveClickMode() : enterClickMode();
      return;
    }
    if (clickMode) leaveClickMode();
    if (e.shiftKey) {
      checks++;
      hide();
    } else if (!busy) check();
  }
  addEventListener("keydown", onKey, true);
  addEventListener("keyup", onKey, true);

  document.addEventListener("fullscreenchange", () => {
    if (!isShown() || !panel.matches(":popover-open")) return;
    panel.hidePopover();
    const host = hostFor();
    if (panel.parentNode !== host) host.appendChild(panel);
    panel.showPopover();
  });
})();
