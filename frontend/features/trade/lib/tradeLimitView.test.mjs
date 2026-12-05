import test from "node:test";
import assert from "node:assert/strict";
import { tradeLimitView } from "./tradeLimitView.mjs";

const quota = { market: "Indian_Market", limit: 2, remaining: 0 };
const scan = (extra = {}) => ({ marketType: "Indian_Market", currency: "INR", totalCost: 8400, ...extra });

test("limit reached: data stays theirs", () => {
  const v = tradeLimitView({ quota, label: "Indian market" });
  assert.equal(v.title, "You've used your 2 free Indian market trades");
  assert.equal(v.body, "Your trades, streak and Mind Score are saved and stay yours.");
  assert.equal(v.scanLine, null);
  assert.equal(v.offerScan, false);
});

test("import bigger than what is left keeps its own message", () => {
  const v = tradeLimitView({ quota: { ...quota, remaining: 1 }, requested: 3, label: "Indian market" });
  assert.equal(v.title, "That import needs 3 entries");
  assert.match(v.body, /Only 1 free Indian market entry remain/);
});

test("their scan number shows only for the same market, with a cost, where a plan can be bought", () => {
  const leak = { scan: scan(), quota: { remaining: 0 } };
  assert.equal(
    tradeLimitView({ quota, leak, purchase: true }).scanLine,
    "Your Leak Scan found ₹8,400 in leaks. Pro shows each one and helps you stop them."
  );
  assert.equal(tradeLimitView({ quota, leak, purchase: false }).scanLine, null);
  assert.equal(tradeLimitView({ quota, leak: { scan: scan({ totalCost: 0 }) }, purchase: true }).scanLine, null);
  assert.equal(tradeLimitView({ quota: { ...quota, market: "Forex" }, leak, purchase: true }).scanLine, null);
});

test("offers the free scan only when none here and one is left", () => {
  assert.equal(tradeLimitView({ quota, leak: { scan: null, quota: { remaining: 1 } } }).offerScan, true);
  assert.equal(tradeLimitView({ quota, leak: { scan: null, quota: { remaining: 0 } } }).offerScan, false);
  assert.equal(tradeLimitView({ quota, leak: { scan: scan(), quota: { remaining: 1 } } }).offerScan, false);
  // Still loading or failed: say nothing.
  assert.equal(tradeLimitView({ quota, leak: null }).offerScan, false);
});
