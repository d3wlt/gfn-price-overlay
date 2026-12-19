globalThis.gfnKeys = (() => {
  const ACTIONS = {
    check: { label: "Price check", binding: { code: "F9", alt: false, shift: false, ctrl: false, meta: false } },
    hide: { label: "Close the panel (only while it is open)", binding: { code: "Escape", alt: false, shift: false, ctrl: false, meta: false } },
    edit: { label: "Open or close the edit view (frees the mouse)", binding: { code: "F9", alt: true, shift: false, ctrl: false, meta: false } },
  };
  const FORMER_DEFAULTS = { hide: [{ code: "F9", alt: false, shift: true, ctrl: false, meta: false }] };
  const MODIFIER_CODES = /^(Shift|Control|Alt|Meta|OS)(Left|Right)?$|^CapsLock$|^Fn/;

  function defaults() {
    return Object.fromEntries(Object.entries(ACTIONS).map(([action, a]) => [action, { ...a.binding }]));
  }

  function isBinding(b) {
    return !!b && typeof b.code === "string" && b.code !== "" && !MODIFIER_CODES.test(b.code);
  }

  function resolve(stored) {
    const out = defaults();
    if (stored && typeof stored === "object") {
      for (const action of Object.keys(ACTIONS)) {
        const b = stored[action];
        if (!isBinding(b)) continue;
        const binding = { code: b.code, alt: !!b.alt, shift: !!b.shift, ctrl: !!b.ctrl, meta: !!b.meta };
        if (!(FORMER_DEFAULTS[action] || []).some((f) => same(f, binding))) out[action] = binding;
      }
    }
    return out;
  }

  function changed(bindings) {
    const base = defaults();
    return Object.fromEntries(Object.entries(bindings).filter(([action, b]) => !base[action] || !same(base[action], b)));
  }

  function fromEvent(e) {
    if (MODIFIER_CODES.test(e.code) || !e.code) return null;
    return { code: e.code, alt: e.altKey, shift: e.shiftKey, ctrl: e.ctrlKey, meta: e.metaKey };
  }

  function same(a, b) {
    return a.code === b.code && a.alt === b.alt && a.shift === b.shift && a.ctrl === b.ctrl && a.meta === b.meta;
  }

  function actionFor(bindings, e) {
    const pressed = fromEvent(e);
    if (!pressed) return null;
    for (const [action, b] of Object.entries(bindings)) if (same(b, pressed)) return action;
    return null;
  }

  function keyName(code) {
    if (code === "Escape") return "Esc";
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit\d$/.test(code)) return code.slice(5);
    if (/^Numpad/.test(code)) return "Num " + code.slice(6);
    return code;
  }

  function name(b) {
    return [b.ctrl && "Ctrl", b.alt && "Option", b.shift && "Shift", b.meta && "Cmd", keyName(b.code)].filter(Boolean).join("+");
  }

  function duplicates(bindings) {
    const seen = new Map();
    const clashes = [];
    for (const [action, b] of Object.entries(bindings)) {
      const key = name(b);
      if (seen.has(key)) clashes.push([seen.get(key), action, key]);
      else seen.set(key, action);
    }
    return clashes;
  }

  return { ACTIONS, defaults, resolve, changed, fromEvent, same, actionFor, name, duplicates };
})();
