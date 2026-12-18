import { test } from "node:test";
import assert from "node:assert/strict";
import "../extension/keys.js";

const K = globalThis.gfnKeys;
const press = (code, mods = {}) => ({ code, altKey: !!mods.alt, shiftKey: !!mods.shift, ctrlKey: !!mods.ctrl, metaKey: !!mods.meta });

test("a shortcut fires only with exactly its modifiers", () => {
  const keys = K.defaults();
  assert.equal(K.actionFor(keys, press("F9")), "check");
  assert.equal(K.actionFor(keys, press("F9", { shift: true })), "hide");
  assert.equal(K.actionFor(keys, press("F9", { alt: true })), "edit");
  assert.equal(K.actionFor(keys, press("F9", { ctrl: true })), null);
  assert.equal(K.actionFor(keys, press("Digit1")), null);
});

test("stored shortcuts replace the defaults one by one and junk falls back", () => {
  const keys = K.resolve({ check: { code: "KeyQ", alt: true }, hide: { code: "ShiftLeft" }, edit: "F2" });
  assert.equal(K.name(keys.check), "Option+Q");
  assert.equal(K.name(keys.hide), "Shift+F9");
  assert.equal(K.name(keys.edit), "Option+F9");
  assert.equal(K.actionFor(keys, press("KeyQ", { alt: true })), "check");
});

test("the same combination on two actions is reported", () => {
  const keys = K.resolve({ hide: { code: "F9" } });
  assert.deepEqual(K.duplicates(keys), [["check", "hide", "F9"]]);
  assert.equal(K.fromEvent(press("AltLeft", { alt: true })), null);
});
