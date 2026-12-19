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
  const K = globalThis.gfnKeys;
  let bindings = K.defaults();
  let lastResponse = null;
  let editMode = false;
  let edits = null;
  let options = null;
  let lockedElement = null;
  let searching = false;
  let opening = false;
  let editStatus = null;
  let editAfterCheck = true;

  if (chrome.storage) {
    chrome.storage.local.get(["keys", "editAfterCheck"]).then((o) => {
      bindings = K.resolve(o.keys);
      editAfterCheck = o.editAfterCheck !== false;
    }, () => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.keys) bindings = K.resolve(changes.keys.newValue);
      if (changes.editAfterCheck) editAfterCheck = changes.editAfterCheck.newValue !== false;
    });
  }
  const keyName = (action) => K.name(bindings[action]);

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
      footer((version ? "v" + version + " · " : "") + keyName("hide") + " closes"),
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
      footer(keyName("hide") + " closes"),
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

  function editsFrom(mods) {
    return mods.map((m) => ({ on: !!(m.matched && m.used), bound: m.matched && Number.isFinite(m.bound) ? m.bound : null }));
  }

  function searchable(result) {
    return (
      (result.mods || []).some((m) => m.matched) ||
      (result.controls || []).length > 0 ||
      !!(result.scope && result.scope.available) ||
      !!(result.corrupted && result.corrupted.available)
    );
  }

  function optionsFrom(result) {
    const controls = {};
    for (const c of result.controls || []) controls[c.key] = { on: c.on, value: c.value };
    const scope = result.scope || {};
    return {
      scope: scope.exact === false ? "category" : "exact",
      notCorrupted: !result.corrupted || result.corrupted.not !== false,
      controls,
    };
  }

  function boundText(n) {
    return n === null ? "" : String(n);
  }

  function editRow(mod, i) {
    const serif = { fontFamily: SERIF, fontVariantCaps: "small-caps", fontSize: "14.5px", lineHeight: "1.25", textAlign: "left" };
    if (!mod.matched) return el({ ...serif, padding: "3px 8px 3px 30px", color: "#77748a" }, mod.line);
    const on = edits[i].on;
    const box = el({
      width: "12px",
      height: "12px",
      boxSizing: "border-box",
      borderRadius: "2px",
      border: "1px solid " + (on ? MOD : alpha(MOD, 0.45)),
      background: on ? MOD : "transparent",
      boxShadow: on ? "inset 0 0 0 2px rgba(12,10,8,0.95)" : "none",
    });
    const toggle = el(
      { display: "grid", gridTemplateColumns: "14px 1fr", columnGap: "8px", alignItems: "center", cursor: "pointer", userSelect: "none" },
      box,
      el({ ...serif, color: on ? MOD : "#77748a" }, mod.line)
    );
    toggle.dataset.modToggle = String(i);
    const input = document.createElement("input");
    input.type = "text";
    input.inputMode = "decimal";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.placeholder = "any";
    input.value = boundText(edits[i].bound);
    input.dataset.modBound = String(i);
    Object.assign(input.style, {
      width: "52px",
      boxSizing: "border-box",
      padding: "2px 5px",
      border: "1px solid " + alpha(GOLD, 0.4),
      borderRadius: "2px",
      background: "rgba(0,0,0,0.55)",
      color: INK,
      font: "13px/1.3 " + SANS,
      fontVariantNumeric: "tabular-nums",
      textAlign: "right",
      outline: "none",
      opacity: on ? "1" : "0.55",
    });
    return el(
      {
        display: "grid",
        gridTemplateColumns: "1fr auto",
        columnGap: "8px",
        alignItems: "center",
        padding: "3px 6px 3px 8px",
        borderRadius: "2px",
        background: on ? alpha(MOD, 0.1) : "transparent",
        boxShadow: on ? "inset 0 0 0 1px " + alpha(MOD, 0.28) : "none",
      },
      toggle,
      el({ display: "flex", alignItems: "center", gap: "5px", fontSize: "11px", color: FAINT }, mod.kind, input)
    );
  }

  function chip(on, ...children) {
    return el(
      {
        display: "flex",
        alignItems: "center",
        gap: "5px",
        padding: "3px 7px",
        border: "1px solid " + (on ? alpha(GOLD, 0.75) : alpha(GOLD, 0.3)),
        borderRadius: "3px",
        background: on ? alpha(GOLD, 0.16) : "transparent",
        color: on ? INK : "#77748a",
        fontSize: "12.5px",
        userSelect: "none",
      },
      ...children
    );
  }

  function nameBar(r) {
    const scope = r.scope;
    const bar = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" };
    const nameStyle = { fontFamily: SERIF, fontVariantCaps: "small-caps", fontSize: "15px", lineHeight: "1.25", textAlign: "left" };
    let name;
    if (scope && scope.available) {
      name = chip(true, el(nameStyle, options.scope === "exact" ? scope.exactLabel : "Category: " + scope.categoryLabel));
      name.style.cursor = "pointer";
      name.dataset.scopeToggle = "1";
    } else {
      name = el({ ...nameStyle, color: INK }, r.item.name || r.item.base || "");
    }
    const corrupted = r.corrupted;
    let side = null;
    if (corrupted && corrupted.available) {
      side = chip(!options.notCorrupted, el({ cursor: "pointer" }, options.notCorrupted ? "Not Corrupted" : "Corrupted"));
      side.style.cursor = "pointer";
      side.dataset.corruptedToggle = "1";
    }
    return el(bar, name, side);
  }

  function controlChip(c) {
    const state = options.controls[c.key] || { on: c.on, value: c.value };
    const input = document.createElement("input");
    input.type = "text";
    input.inputMode = "numeric";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.value = boundText(state.value);
    input.dataset.controlValue = c.key;
    Object.assign(input.style, {
      width: "34px",
      boxSizing: "border-box",
      padding: "1px 4px",
      border: "1px solid " + alpha(GOLD, 0.4),
      borderRadius: "2px",
      background: "rgba(0,0,0,0.55)",
      color: INK,
      font: "12.5px/1.3 " + SANS,
      fontVariantNumeric: "tabular-nums",
      textAlign: "right",
      outline: "none",
      opacity: state.on ? "1" : "0.55",
    });
    const label = el({ cursor: "pointer" }, c.label);
    label.dataset.controlToggle = c.key;
    return chip(state.on, label, input);
  }

  function controlsRow(r) {
    if (!(r.controls || []).length) return null;
    return el({ display: "flex", flexWrap: "wrap", gap: "6px" }, ...r.controls.map(controlChip));
  }

  function actionButton(text, action, primary) {
    const b = el(
      {
        padding: "5px 16px",
        border: "1px solid " + alpha(GOLD, primary ? 0.75 : 0.4),
        borderRadius: "3px",
        background: primary ? alpha(GOLD, 0.18) : "transparent",
        color: primary ? INK : MUTED,
        fontWeight: "600",
        cursor: "pointer",
        userSelect: "none",
      },
      text
    );
    b.dataset.action = action;
    return b;
  }

  function editBlock(r) {
    const mods = r.mods || [];
    const editable = searchable(r);
    editStatus = el({ minHeight: "16px", paddingTop: "5px", textAlign: "center", fontSize: "12px", color: MUTED }, "");
    return el(
      { display: "flex", flexDirection: "column", gap: "3px", padding: "10px 12px 0" },
      r.pending && el({ textAlign: "center", color: MUTED, fontSize: "12.5px", paddingBottom: "4px" }, "Pick the mods you want, then press Enter or Search."),
      nameBar(r),
      controlsRow(r),
      ...mods.map(editRow),
      !mods.some((m) => m.matched) && el({ textAlign: "center", color: MUTED, fontSize: "12.5px" }, "No mods to change for this item."),
      r.item.corrupted && !(r.corrupted && r.corrupted.available) && el({ textAlign: "center", color: "#e0584a", fontFamily: SERIF, fontVariantCaps: "small-caps", fontSize: "15px" }, "Corrupted"),
      el({ marginTop: "4px", textAlign: "center", fontSize: "12px", color: FAINT, textWrap: "balance" }, r.used.join(", ")),
      el(
        { display: "flex", justifyContent: "center", gap: "8px", marginTop: "6px" },
        editable && actionButton(r.pending ? "Search" : "Search again", "search", true),
        actionButton("Open in trade", "trade", false),
        actionButton("Done", "done", !editable)
      ),
      editStatus
    );
  }

  function renderResult(response, editing) {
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
    out.push(editing ? editBlock(r) : body);

    if (r.pending) {
      if (!editing) out.push(rule(), el({ textAlign: "center", color: INK }, "Not searched yet. " + keyName("edit") + " to pick mods."));
    } else if (r.listings.length === 0) {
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
    if (!r.pending) {
      out.push(
        el(
          { margin: "6px 16px 0", textAlign: "center", fontSize: "11.5px", color: FAINT, textWrap: "balance" },
          "Results from pathofexile.com/trade · " + r.league + (r.cached ? " · cached" : "")
        )
      );
    }
    out.push(
      footer(timingText(r.ms, r.tokens === null ? null : captureMs)),
      el(
        { padding: "0 12px 7px", textAlign: "center", fontSize: "11.5px", color: FAINT, fontVariantNumeric: "tabular-nums", textWrap: "balance" },
        editing
          ? keyName("edit") + " or Done gives the mouse back · Enter searches"
          : (r.tokens ? r.tokens + " tokens · " : "") + "v" + response.version + " · " + keyName("hide") + " closes · " + keyName("edit") + " edits"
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
    if (generation !== checks) return;
    lastResponse = response;
    if (response && response.ok && (editAfterCheck || response.result.pending)) enterEditMode();
    else show(renderResult(response));
  }

  function enterEditMode() {
    if (busy) return;
    if (!lastResponse || !lastResponse.ok) {
      show(errorPanel("Nothing to edit", null, "Price-check an item first with " + keyName("check") + "."));
      return;
    }
    editMode = true;
    edits = editsFrom(lastResponse.result.mods || []);
    options = optionsFrom(lastResponse.result);
    lockedElement = document.pointerLockElement;
    if (lockedElement) document.exitPointerLock();
    show(renderResult(lastResponse, true), true);
    panel.style.pointerEvents = "auto";
    panel.style.overflowY = "auto";
  }

  function leaveEditMode(relock, showResult) {
    editMode = false;
    searching = false;
    checks++;
    if (panel.contains(document.activeElement)) document.activeElement.blur();
    panel.style.pointerEvents = "none";
    panel.style.overflowY = "hidden";
    if (showResult) show(renderResult(lastResponse));
    const target = lockedElement;
    lockedElement = null;
    if (!relock || !target || !target.isConnected || document.pointerLockElement) return;
    const generation = checks;
    Promise.resolve(target.requestPointerLock()).catch(() => {
      if (generation === checks && !editMode) show(errorPanel("Mouse not returned", null, "Click the game once to give it the mouse back."));
    });
  }

  function closeEditMode() {
    hide();
    leaveEditMode(true, false);
  }

  function rerenderEdit() {
    const scroll = panel.scrollTop;
    show(renderResult(lastResponse, true), true);
    panel.scrollTop = scroll;
  }

  function readBounds() {
    for (const input of panel.querySelectorAll("[data-mod-bound]")) {
      const text = input.value.trim().replace(",", ".");
      const n = Number(text);
      if (text !== "" && !Number.isFinite(n)) return input.value;
      edits[Number(input.dataset.modBound)].bound = text === "" ? null : n;
    }
    for (const input of panel.querySelectorAll("[data-control-value]")) {
      const text = input.value.trim();
      const n = Number(text);
      if (text !== "" && !Number.isFinite(n)) return input.value;
      options.controls[input.dataset.controlValue].value = text === "" ? null : n;
    }
    return null;
  }

  function showBad(text) {
    editStatus.style.color = ERROR;
    editStatus.textContent = "Not a number: " + text;
  }

  async function openInTrade() {
    if (opening) return;
    const bad = readBounds();
    if (bad !== null) return showBad(bad);
    opening = true;
    const generation = checks;
    editStatus.style.color = MUTED;
    editStatus.textContent = "Opening the trade site...";
    let response = null;
    try {
      response = await chrome.runtime.sendMessage({ type: "open-trade", checkId: lastResponse.result.checkId, edits, options });
    } catch (err) {
      response = { ok: false, stage: "extension", message: String(err && err.message ? err.message : err) };
    } finally {
      opening = false;
    }
    if (generation !== checks) return;
    if (!response || !response.ok) {
      editStatus.style.color = ERROR;
      editStatus.textContent = "Could not open the trade site" + (response ? " (" + response.stage + "): " + response.message : "");
      return;
    }
    editStatus.style.color = MUTED;
    editStatus.textContent = response.result.place === "window" ? "Opened in your other browser window." : "Opened in a new tab next to the game.";
  }
  async function searchAgain() {
    if (searching || !searchable(lastResponse.result)) return;
    const bad = readBounds();
    if (bad !== null) return showBad(bad);
    searching = true;
    const generation = ++checks;
    editStatus.style.color = MUTED;
    editStatus.textContent = "Searching...";
    let response = null;
    try {
      response = await chrome.runtime.sendMessage({ type: "search-again", checkId: lastResponse.result.checkId, edits, options });
    } catch (err) {
      response = { ok: false, stage: "extension", message: String(err && err.message ? err.message : err) };
    }
    if (generation !== checks) return;
    searching = false;
    if (!response || !response.ok) {
      editStatus.style.color = ERROR;
      editStatus.textContent = "Search failed" + (response ? " (" + response.stage + "): " + response.message : "");
      return;
    }
    lastResponse = response;
    edits = editsFrom(response.result.mods || []);
    options = optionsFrom(response.result);
    rerenderEdit();
  }

  function nudge(input, up) {
    const i = Number(input.dataset.modBound);
    const text = input.value.trim().replace(",", ".");
    const current = text === "" || !Number.isFinite(Number(text)) ? 0 : Number(text);
    const step = Math.abs(current) >= 10 ? 1 : 0.1;
    const next = Math.round((current + (up ? step : -step)) * 10) / 10;
    input.value = boundText(next);
    edits[i].bound = next;
  }

  function onPanelPointer(e) {
    if (!editMode || !panel || !panel.contains(e.target)) return;
    e.stopImmediatePropagation();
    const input = e.target.closest("[data-mod-bound], [data-control-value]");
    if (e.type === "contextmenu" || (e.type === "mousedown" && !input)) e.preventDefault();
    if (e.type === "wheel" && input) {
      e.preventDefault();
      if (searching || !input.dataset.modBound) return;
      nudge(input, e.deltaY < 0);
      return;
    }
    if (e.type !== "click") return;
    const action = e.target.closest("[data-action]");
    if (action && action.dataset.action === "done") return closeEditMode();
    if (searching) return;
    const toggle = e.target.closest("[data-mod-toggle]");
    if (toggle) {
      const bad = readBounds();
      if (bad !== null) return showBad(bad);
      const i = Number(toggle.dataset.modToggle);
      edits[i].on = !edits[i].on;
      rerenderEdit();
      return;
    }
    const optionToggle = e.target.closest("[data-scope-toggle], [data-corrupted-toggle], [data-control-toggle]");
    if (optionToggle) {
      const bad = readBounds();
      if (bad !== null) return showBad(bad);
      if (optionToggle.dataset.scopeToggle) options.scope = options.scope === "exact" ? "category" : "exact";
      else if (optionToggle.dataset.corruptedToggle) options.notCorrupted = !options.notCorrupted;
      else {
        const control = options.controls[optionToggle.dataset.controlToggle];
        control.on = !control.on;
      }
      rerenderEdit();
      return;
    }
    if (action && action.dataset.action === "search") searchAgain();
    if (action && action.dataset.action === "trade") openInTrade();
  }
  for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "contextmenu", "wheel"]) {
    addEventListener(type, onPanelPointer, { capture: true, passive: false });
  }
  document.addEventListener("pointerlockchange", () => {
    if (editMode && document.pointerLockElement) leaveEditMode(false, true);
  });

  function typingInPanel(e) {
    return editMode && panel && panel.contains(e.target) && e.target.matches("[data-mod-bound], [data-control-value]");
  }

  function plainTyping(e) {
    return !e.altKey && !e.ctrlKey && !e.metaKey && !/^(F\d+|Escape)$/.test(e.code);
  }

  const swallowed = new Set();
  addEventListener("blur", () => swallowed.clear());

  function onKey(e) {
    const typing = typingInPanel(e);
    let action = e.type === "keydown" && !e.repeat && !(typing && plainTyping(e)) ? K.actionFor(bindings, e) : null;
    if (action === "hide" && !isShown()) action = null;
    if (action || (editMode && e.type === "keydown")) swallowed.add(e.code);
    const held = !action && swallowed.has(e.code);
    if (e.type === "keyup") swallowed.delete(e.code);
    if (!action && !held) return;
    e.stopImmediatePropagation();
    if (!action) {
      if (editMode && e.type === "keydown" && (e.code === "Enter" || e.code === "NumpadEnter")) {
        e.preventDefault();
        searchAgain();
      }
      return;
    }
    e.preventDefault();
    if (action === "edit") {
      editMode ? closeEditMode() : enterEditMode();
      return;
    }
    if (editMode) leaveEditMode(true, false);
    if (action === "hide") {
      checks++;
      hide();
    } else if (!busy) check();
  }
  addEventListener("keydown", onKey, true);
  addEventListener("keyup", onKey, true);
  addEventListener("keypress", onKey, true);

  document.addEventListener("fullscreenchange", () => {
    if (!isShown() || !panel.matches(":popover-open")) return;
    panel.hidePopover();
    const host = hostFor();
    if (panel.parentNode !== host) host.appendChild(panel);
    panel.showPopover();
  });
})();
