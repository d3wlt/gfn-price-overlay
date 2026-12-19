import { test } from "node:test";
import assert from "node:assert/strict";
import "../extension/keys.js";

const K = globalThis.gfnKeys;
const press = (code, mods = {}) => ({ code, altKey: !!mods.alt, shiftKey: !!mods.shift, ctrlKey: !!mods.ctrl, metaKey: !!mods.meta });

test("a shortcut fires only with exactly its modifiers", () => {
  const keys = K.defaults();
  assert.equal(K.actionFor(keys, press("F9")), "check");
  assert.equal(K.actionFor(keys, press("Escape")), "hide");
  assert.equal(K.actionFor(keys, press("F9", { shift: true })), null);
  assert.equal(K.actionFor(keys, press("F9", { alt: true })), "edit");
  assert.equal(K.actionFor(keys, press("F9", { ctrl: true })), null);
  assert.equal(K.actionFor(keys, press("Digit1")), null);
});

test("stored shortcuts replace the defaults one by one and junk falls back", () => {
  const keys = K.resolve({ check: { code: "KeyQ", alt: true }, hide: { code: "ShiftLeft" }, edit: "F2" });
  assert.equal(K.name(keys.check), "Option+Q");
  assert.equal(K.name(keys.hide), "Esc");
  assert.equal(K.name(keys.edit), "Option+F9");
  assert.equal(K.actionFor(keys, press("KeyQ", { alt: true })), "check");
});

test("a saved former default for closing (Shift+F9) gives way to Esc, other saved keys stay", () => {
  const keys = K.resolve({ check: { code: "F9" }, hide: { code: "F9", shift: true }, edit: { code: "F8", alt: true } });
  assert.equal(K.name(keys.hide), "Esc");
  assert.equal(K.name(keys.edit), "Option+F8");
  assert.equal(K.name(K.resolve({ hide: { code: "F8" } }).hide), "F8");
});

test("the options page saves only the shortcuts that differ from the defaults", () => {
  const keys = K.defaults();
  assert.deepEqual(K.changed(keys), {});
  keys.edit = { code: "F8", alt: true, shift: false, ctrl: false, meta: false };
  assert.deepEqual(Object.keys(K.changed(keys)), ["edit"]);
});

test("the same combination on two actions is reported", () => {
  const keys = K.resolve({ hide: { code: "F9" } });
  assert.deepEqual(K.duplicates(keys), [["check", "hide", "F9"]]);
  assert.equal(K.fromEvent(press("AltLeft", { alt: true })), null);
});
