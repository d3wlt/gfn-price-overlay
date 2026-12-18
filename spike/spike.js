(() => {
  const CHECK_KEY = "F9";
  const SAVE_KEY = "F10";
  const HIDE_AFTER_MS = 25000;

  const cursor = { x: null, y: null, moves: 0, lockedMoves: 0, dx: 0, dy: 0 };
  let panel = null;
  let hideTimer = null;
  let lastFrame = null;

  function onMove(e) {
    cursor.moves++;
    if (document.pointerLockElement) {
      cursor.lockedMoves++;
      cursor.dx += e.movementX;
      cursor.dy += e.movementY;
    } else {
      cursor.x = e.clientX;
      cursor.y = e.clientY;
    }
  }
  addEventListener("pointermove", onMove, true);
  addEventListener("mousemove", onMove, true);

  function findVideo() {
    let best = null;
    let bestArea = 0;
    for (const v of document.querySelectorAll("video")) {
      const r = v.getBoundingClientRect();
      const area = r.width * r.height;
      if (v.videoWidth > 0 && area > bestArea) {
        best = v;
        bestArea = area;
      }
    }
    return best;
  }

  function videoBox(video) {
    const r = video.getBoundingClientRect();
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const fit = getComputedStyle(video).objectFit || "fill";
    let sx = r.width / vw;
    let sy = r.height / vh;
    if (fit === "contain" || fit === "scale-down") sx = sy = Math.min(sx, sy);
    else if (fit === "cover") sx = sy = Math.max(sx, sy);
    const offX = (r.width - vw * sx) / 2;
    const offY = (r.height - vh * sy) / 2;
    return { r, vw, vh, fit, sx, sy, offX, offY };
  }

  function grabFrame(video) {
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(video, 0, 0);
    let mean = null;
    let readError = null;
    try {
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let sum = 0;
      let n = 0;
      const step = 4 * 97;
      for (let i = 0; i < data.length; i += step) {
        sum += data[i] + data[i + 1] + data[i + 2];
        n += 3;
      }
      mean = Math.round(sum / n);
    } catch (err) {
      readError = String(err && err.name ? err.name : err);
    }
    return { canvas, mean, readError };
  }

  function cropAroundCursor(frame, box, cx, cy) {
    const w = Math.round(box.vw * 0.7);
    const x0 = Math.max(0, Math.min(box.vw - w, Math.round(cx - w / 2)));
    const out = document.createElement("canvas");
    const scale = Math.min(1, 480 / w);
    out.width = Math.round(w * scale);
    out.height = Math.round(box.vh * scale);
    out.getContext("2d").drawImage(frame.canvas, x0, 0, w, box.vh, 0, 0, out.width, out.height);
    if (cy !== null) {
      const g = out.getContext("2d");
      g.strokeStyle = "#ff00ff";
      g.lineWidth = 2;
      g.beginPath();
      g.arc((cx - x0) * scale, cy * scale, 10, 0, Math.PI * 2);
      g.stroke();
    }
    return out;
  }

  function ensurePanel() {
    if (panel && panel.isConnected) return panel;
    panel = document.createElement("div");
    panel.id = "gfn-price-overlay-test";
    const hasPopover = typeof panel.showPopover === "function";
    if (hasPopover) panel.setAttribute("popover", "manual");
    Object.assign(panel.style, {
      position: "fixed",
      inset: "auto",
      top: "12px",
      left: "12px",
      margin: "0",
      zIndex: "2147483647",
      maxWidth: "520px",
      maxHeight: "90vh",
      overflow: "auto",
      padding: "10px",
      border: "2px solid #ff00ff",
      background: "rgba(0,0,0,0.88)",
      color: "#7CFC00",
      font: "13px/1.35 Menlo, monospace",
      whiteSpace: "pre-wrap",
      pointerEvents: "none",
    });
    (document.body || document.documentElement).appendChild(panel);
    return panel;
  }

  function showPanel() {
    const p = ensurePanel();
    let method = "fixed div";
    if (typeof p.showPopover === "function") {
      try {
        if (p.matches(":popover-open")) p.hidePopover();
        p.showPopover();
        method = "top-layer popover";
      } catch (err) {
        method = "fixed div (popover failed: " + err.name + ")";
      }
    }
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (p.matches(":popover-open")) p.hidePopover();
      p.style.display = "none";
    }, HIDE_AFTER_MS);
    p.style.display = "block";
    return method;
  }

  function describe(el) {
    if (!el) return "none";
    return el.tagName.toLowerCase() + (el.id ? "#" + el.id : "");
  }

  function runCheck() {
    const lines = [];
    const method = showPanel();
    lines.push("GFN overlay test  " + new Date().toLocaleTimeString());
    lines.push("1 hotkey: " + CHECK_KEY + " received");
    lines.push("2 panel shown as: " + method);
    lines.push("  fullscreen element: " + describe(document.fullscreenElement));
    lines.push("  pointer lock element: " + describe(document.pointerLockElement));
    lines.push("3 cursor (page px): " + (cursor.x === null ? "never seen" : cursor.x + "," + cursor.y));
    lines.push("  moves seen: " + cursor.moves + ", while locked: " + cursor.lockedMoves + " (sum dx " + cursor.dx + ", dy " + cursor.dy + ")");

    const video = findVideo();
    let thumb = null;
    if (!video) {
      lines.push("4 video: NOT FOUND (" + document.querySelectorAll("video").length + " video elements)");
    } else {
      const box = videoBox(video);
      lines.push("4 video: " + box.vw + "x" + box.vh + " shown " + Math.round(box.r.width) + "x" + Math.round(box.r.height) + " fit=" + box.fit);
      const frame = grabFrame(video);
      lastFrame = frame;
      if (frame.readError) lines.push("  frame read: FAILED " + frame.readError);
      else lines.push("  frame mean brightness: " + frame.mean + (frame.mean < 3 ? "  (looks BLACK)" : "  (has content)"));
      let cx = null;
      let cy = null;
      if (cursor.x !== null) {
        cx = Math.round((cursor.x - box.r.left - box.offX) / box.sx);
        cy = Math.round((cursor.y - box.r.top - box.offY) / box.sy);
        lines.push("  cursor in video px: " + cx + "," + cy);
      }
      thumb = cropAroundCursor(frame, box, cx === null ? box.vw / 2 : cx, cy);
      lines.push("  crop below: is the item text readable? pink ring = cursor");
    }
    lines.push(SAVE_KEY + " saves the full frame as PNG. Panel hides in 25 s.");

    panel.textContent = lines.join("\n");
    if (thumb) {
      thumb.style.display = "block";
      thumb.style.marginTop = "8px";
      thumb.style.maxWidth = "100%";
      panel.appendChild(thumb);
    }
  }

  function saveFrame() {
    const video = findVideo();
    if (!video) return;
    const frame = grabFrame(video);
    frame.canvas.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "gfn-frame-" + Date.now() + ".png";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }, "image/png");
  }

  addEventListener(
    "keydown",
    (e) => {
      if (e.code !== CHECK_KEY && e.code !== SAVE_KEY) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (e.code === CHECK_KEY) runCheck();
      else saveFrame();
    },
    true
  );
  addEventListener(
    "keyup",
    (e) => {
      if (e.code === CHECK_KEY || e.code === SAVE_KEY) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true
  );

  document.addEventListener("fullscreenchange", () => {
    if (panel && panel.style.display !== "none" && panel.matches(":popover-open")) {
      panel.hidePopover();
      panel.showPopover();
    }
  });
})();
