import test from "node:test";
import assert from "node:assert/strict";
import { readLimitCopy, readsFromQuota, screenshotReadsLabel } from "./screenshotReads.mjs";

const starterQuota = (dayUsed, monthUsed = dayUsed) => ({
  tier: "starter",
  daily: { limit: 20, used: dayUsed, remaining: 20 - dayUsed },
  monthly: { limit: 300, used: monthUsed, remaining: 300 - monthUsed },
});

test("free plan keeps the per-market counter", () => {
  const reads = readsFromQuota({ tier: "free", daily: { limit: 10 }, free: { market: "Forex", limit: 2, used: 1, remaining: 1 } });
  assert.equal(reads.paid, false);
  assert.equal(screenshotReadsLabel(reads, "Forex"), "1 of 2 free screenshot reads left · Forex");
  assert.equal(readLimitCopy(reads, "Forex").upgrade.label, "Unlock with Starter");
});

test("Starter sees today's reads", () => {
  const reads = readsFromQuota(starterQuota(5, 40));
  assert.deepEqual([reads.paid, reads.period, reads.remaining, reads.limit], [true, "day", 15, 20]);
  assert.equal(screenshotReadsLabel(reads), "15 of 20 screenshot reads left today");
});

test("the monthly allowance shows when it runs out first", () => {
  const reads = readsFromQuota(starterQuota(2, 295));
  assert.equal(reads.period, "month");
  assert.equal(screenshotReadsLabel(reads), "5 of 300 screenshot reads left this month");
});

test("Starter at the limit is offered Pro, not Starter", () => {
  const copy = readLimitCopy(readsFromQuota(starterQuota(20, 100)), "Forex");
  assert.equal(copy.title, "You've used today's screenshot reads");
  assert.equal(copy.text, "Starter includes 20 screenshot reads a day. You can still log this trade by typing it in.");
  assert.deepEqual(copy.upgrade, { tier: "pro", label: "Unlock with Pro" });
});

test("Elite at the limit gets no upgrade button", () => {
  const reads = readsFromQuota({ tier: "elite", daily: { limit: 75, used: 75, remaining: 0 }, monthly: { limit: 700, used: 200, remaining: 500 } });
  assert.equal(readLimitCopy(reads, "Forex").upgrade, null);
});

test("no data means no counter", () => {
  assert.equal(readsFromQuota(null), null);
  assert.equal(screenshotReadsLabel(null), null);
});
