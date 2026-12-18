(() => {
  const HOTKEY = "F9";
  const MAX_FRAME_WIDTH = 1600;
  const JPEG_QUALITY = 0.88;
  const HIDE_AFTER_MS = 40000;

  let panel = null;
  let hideTimer = null;
  let busy = false;
  let checks = 0;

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
      width: "380px",
      maxHeight: "80vh",
      overflow: "hidden",
      padding: "10px 12px",
      border: "1px solid #a38d6d",
      borderRadius: "4px",
      background: "rgba(12,10,8,0.92)",
      color: "#e8dcc4",
      font: "13px/1.4 -apple-system, BlinkMacSystemFont, sans-serif",
      pointerEvents: "none",
      boxShadow: "0 2px 12px rgba(0,0,0,0.6)",
    });
    (document.body || document.documentElement).appendChild(panel);
    return panel;
  }

  function line(text, style) {
    const div = document.createElement("div");
    div.textContent = text;
    if (style) Object.assign(div.style, style);
    return div;
  }

  function show(children, sticky) {
    const p = ensurePanel();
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

  const MUTED = { color: "#9a8f7c", fontSize: "12px" };
  const TITLE = { fontWeight: "600", fontSize: "14px", color: "#f3e2b3" };
  const ERROR = { color: "#ff8a7a" };

  function renderResult(response) {
    const out = [];
    if (!response) {
      out.push(line("Price check failed", ERROR));
      out.push(line("No answer from the extension. Reload the GFN tab after updating it.", MUTED));
      return out;
    }
    if (!response.ok) {
      out.push(line("Price check failed at " + response.stage + (response.status ? " (HTTP " + response.status + ")" : ""), ERROR));
      out.push(line(response.message));
      out.push(line("v" + response.version, MUTED));
      return out;
    }
    const r = response.result;
    const title = [r.item.name, r.item.base].filter((s, i, a) => s && a.indexOf(s) === i).join(", ");
    out.push(line(title || "Item", TITLE));
    out.push(line((r.item.rarity || "") + (r.item.corrupted ? ", corrupted" : "") + " · " + r.league, MUTED));
    out.push(line("Search: " + r.used.join(", "), { ...MUTED, marginTop: "4px" }));
    if (r.listings.length === 0) {
      out.push(line("No listings found (" + r.total + " results).", { marginTop: "6px" }));
    } else {
      out.push(line(r.total.toLocaleString("en-GB") + " listed, cheapest:", { marginTop: "6px" }));
      for (const l of r.listings) {
        const row = document.createElement("div");
        row.style.display = "flex";
        row.style.justifyContent = "space-between";
        const price = document.createElement("span");
        price.textContent = l.amount + " " + l.currency;
        price.style.fontVariantNumeric = "tabular-nums";
        const age = document.createElement("span");
        age.textContent = l.age;
        Object.assign(age.style, MUTED);
        row.append(price, age);
        out.push(row);
      }
    }
    if (r.unmatched.length) out.push(line("Not searched: " + r.unmatched.join("; "), { ...MUTED, marginTop: "4px" }));
    out.push(
      line(
        (r.ms / 1000).toFixed(1) + " s" + (r.tokens ? " · " + r.tokens + " tokens" : "") + " · v" + response.version + " · Shift+F9 hides",
        { ...MUTED, marginTop: "6px" }
      )
    );
    return out;
  }

  async function check() {
    const video = findVideo();
    if (!video) {
      show([line("Price check failed", ERROR), line("No game video found on this page.")]);
      return;
    }
    let jpegBase64;
    try {
      jpegBase64 = grabJpegBase64(video);
    } catch (err) {
      show([line("Price check failed at capture", ERROR), line(String(err && err.name ? err.name : err))]);
      return;
    }
    busy = true;
    const generation = ++checks;
    show([line("Reading item...", TITLE), line("Gemini, then the trade site. Usually 5 to 20 s.", MUTED)], true);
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

  function onKey(e) {
    if (e.code !== HOTKEY) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type !== "keydown" || e.repeat) return;
    if (e.shiftKey) {
      checks++;
      hide();
    } else if (!busy) check();
  }
  addEventListener("keydown", onKey, true);
  addEventListener("keyup", onKey, true);

  document.addEventListener("fullscreenchange", () => {
    if (isShown() && panel.matches(":popover-open")) {
      panel.hidePopover();
      panel.showPopover();
    }
  });
})();
