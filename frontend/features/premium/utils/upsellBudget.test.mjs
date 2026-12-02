import { test } from "node:test";
import assert from "node:assert/strict";
import { claimUpsellSlot, upsellSlotHolder } from "./upsellBudget.mjs";

const mem = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
};

test("one banner per session: first wins, it keeps its slot, others wait", () => {
  const storage = mem();
  assert.equal(claimUpsellSlot("banner", "trial", { storage }), true);
  assert.equal(claimUpsellSlot("banner", "trial", { storage }), true, "same banner on another page");
  assert.equal(claimUpsellSlot("banner", "rescue", { storage }), false);
  assert.equal(upsellSlotHolder("banner", { storage }), "trial");
});

test("banner and prompt slots are separate", () => {
  const storage = mem();
  assert.equal(claimUpsellSlot("banner", "trial", { storage }), true);
  assert.equal(claimUpsellSlot("prompt", "after-save", { storage }), true);
  assert.equal(claimUpsellSlot("prompt", "mind-nudge", { storage }), false);
});

test("bad input and blocked storage", () => {
  assert.equal(claimUpsellSlot("toast", "x", { storage: mem() }), false);
  assert.equal(claimUpsellSlot("banner", "", { storage: mem() }), false);
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  assert.equal(claimUpsellSlot("banner", "trial", { storage: broken }), true);
});
