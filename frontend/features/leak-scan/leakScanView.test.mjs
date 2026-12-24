import test from "node:test";
import assert from "node:assert/strict";
import {
  basisLine, confirmLine, datesNote, defaultScanMarket, formatMoney, headline, leakCountLine, lockCopy, moreScansOffer,
  nextScanLine, offerLine, pickFiles, planResultLine, quotaLine, scanErrorMessage, scansByMarket,
} from "./leakScanView.mjs";

test("offer line weighs the price against the leaks", () => {
  const offer = { tier: "pro", amount: 699, perDay: 23 };
  const locked = (totalCost, extra = {}) => ({ detailsLocked: true, currency: "INR", totalCost, upgradeOffer: offer, ...extra });
  assert.equal(offerLine(locked(8400)), "Pro is ₹699 a month, about ₹23 a day. That's less than these leaks cost you.");
  assert.equal(offerLine(locked(699)), "Pro is ₹699 a month, about ₹23 a day. That's less than these leaks cost you.");
  assert.equal(offerLine(locked(300)), "Pro shows each leak and the trades behind it, about ₹23 a day.");
  assert.equal(offerLine(locked(0)), null);
  assert.equal(offerLine(locked(8400, { currency: "USD" })), null);
  assert.equal(offerLine(locked(8400, { detailsLocked: false })), null);
  assert.equal(offerLine(locked(8400, { upgradeOffer: undefined })), null);
  assert.equal(offerLine(locked(8400, { upgradeOffer: { tier: "pro", amount: 0, perDay: 0 } })), null);
  assert.equal(offerLine(null), null);
});

test("headline uses ₹ for Indian and $ for Forex", () => {
  assert.equal(headline({ totalCost: 14200, currency: "INR" }), "Emotions cost you ₹14,200");
  assert.equal(headline({ totalCost: 31.75, currency: "USD" }), "Emotions cost you $31.75");
  assert.equal(headline({ totalCost: 0, currency: "INR" }), "No big emotion leaks found");
  assert.equal(formatMoney(1234567, "INR"), "₹12,34,567");
});

test("basis line counts trades and journal trades", () => {
  assert.equal(basisLine({ tradesRead: 42, tradesFromJournal: 0 }), "Based on 42 trades");
  assert.equal(basisLine({ tradesRead: 1, tradesFromJournal: 1 }), "Based on 1 trade · 1 from your journal");
  assert.equal(leakCountLine({ count: 3 }), "3 trades");
});

test("dates note only when the screenshots had no dates", () => {
  assert.equal(datesNote({ hasDates: true }), null);
  assert.match(datesNote({ hasDates: false }), /no dates/);
});

test("next scan line", () => {
  assert.equal(nextScanLine({ remaining: 1 }), null);
  assert.match(nextScanLine({ remaining: 0, nextScanAt: "2026-12-30T00:00:00.000Z" }), /Dec/);
  assert.equal(nextScanLine({ tier: "free", limit: 1, remaining: 0, nextScanAt: null }), "You've used your free scan.");
  assert.match(nextScanLine({ tier: "pro", limit: 4, remaining: 0, nextScanAt: "2026-12-30T00:00:00.000Z" }), /^You've used all 4 scans\. You can scan again on .*Dec/);
  assert.equal(nextScanLine({ remaining: 0, nextScanAt: "nope" }), "You've used your scan.");
});

const quota = (tier, limit, used, extra = {}) => ({ tier, limit, used, remaining: Math.max(0, limit - used), windowDays: 30, ...extra });

test("quota line is different on every plan", () => {
  assert.equal(quotaLine(quota("free", 1, 0)), "Free plan: 1 scan every 30 days.");
  assert.equal(quotaLine(quota("starter", 2, 0)), "Starter plan: 2 scans every 30 days.");
  assert.equal(quotaLine(quota("pro", 4, 1)), "Pro plan: 3 of 4 scans left in this 30-day period.");
  assert.equal(quotaLine(quota("elite", 8, 8)), "Elite plan: 8 scans every 30 days.");
  assert.equal(quotaLine(quota("pro", 4, 0, { proTaste: true })), "Trying Pro free: 4 scans every 30 days.");
  assert.equal(quotaLine({ limit: 1, used: 0, remaining: 1 }), null); // older server
  assert.equal(quotaLine(null), null);
});

test("what the plan shows: nothing while loading or unknown", () => {
  assert.match(planResultLine({ allowed: true }), /what it cost/);
  assert.match(planResultLine({ allowed: false, requiredTierLabel: "Pro" }), /part of Pro\.$/);
  assert.equal(planResultLine({ allowed: false, loading: true }), null);
  assert.equal(planResultLine({ allowed: false, requiredTierLabel: null }), null);
});

test("more scans offer only when it opens a scan now", () => {
  const starter = { tier: "starter", scans: 2 };
  assert.deepEqual(moreScansOffer(quota("free", 1, 1, { moreScans: starter })), { tier: "starter", label: "Starter", text: "Starter gives you 2 scans every 30 days." });
  assert.equal(moreScansOffer(quota("free", 1, 0, { moreScans: starter })), null);
  assert.equal(moreScansOffer(quota("free", 1, 3, { moreScans: starter })), null); // used 3 before a downgrade
  assert.equal(moreScansOffer(quota("elite", 8, 8, { moreScans: null })), null);
});

test("confirm line says what it uses; free only on Free", () => {
  assert.match(confirmLine(quota("free", 1, 0)), /free scan/);
  assert.equal(confirmLine(quota("pro", 4, 1)), "This uses 1 of the 3 scans you have left.");
  assert.equal(confirmLine(quota("pro", 4, 3)), "This uses your last scan for now.");
  assert.equal(confirmLine(null), "This uses one scan.");
});

test("lock names the plan from the server; one leak hides only its trades", () => {
  assert.equal(lockCopy({ upgradeTier: "elite", leaks: [{}, {}] }).tierLabel, "Elite");
  assert.equal(lockCopy({ leaks: [{}, {}] }).title, "What each leak cost");
  assert.equal(lockCopy({ leaks: [{}] }).text, "See which trades did it.");
});

test("results per market, also from an older server", () => {
  const fx = { marketType: "Forex" };
  const ind = { marketType: "Indian_Market" };
  assert.deepEqual(scansByMarket({ scan: fx }), { Forex: fx });
  assert.deepEqual(scansByMarket(null), {});
  assert.equal(defaultScanMarket({ scan: fx, scans: { Forex: fx } }, "Indian_Market"), "Forex");
  assert.equal(defaultScanMarket({ scan: fx, scans: { Forex: fx, Indian_Market: ind } }, "Indian_Market"), "Indian_Market");
  assert.equal(defaultScanMarket({ scan: null, scans: {} }, "Indian_Market"), "Indian_Market");
  assert.equal(defaultScanMarket(undefined, "Forex"), "Forex");
  // Left the page while a Forex scan ran: come back to that result.
  const now = Date.parse("2026-12-24T10:00:00.000Z");
  const both = (createdAt) => ({ scan: { ...fx, createdAt }, scans: { Forex: { ...fx, createdAt }, Indian_Market: ind } });
  assert.equal(defaultScanMarket(both("2026-12-24T09:50:00.000Z"), "Indian_Market", now), "Forex");
  assert.equal(defaultScanMarket(both("2026-12-20T09:50:00.000Z"), "Indian_Market", now), "Indian_Market");
});

test("pickFiles keeps images only, max 10", () => {
  const img = (n) => ({ name: `${n}.png`, type: "image/png" });
  const r = pickFiles([], [img(1), { name: "a.pdf", type: "application/pdf" }]);
  assert.equal(r.files.length, 1);
  assert.match(r.error, /JPEG/);
  const many = pickFiles([], Array.from({ length: 12 }, (_, i) => img(i)));
  assert.equal(many.files.length, 10);
  assert.match(many.error, /up to 10/);
});

test("scan error messages", () => {
  assert.equal(scanErrorMessage({ data: { errorCode: "LEAK_SCAN_LIMIT", message: "used" } }), "used");
  assert.equal(scanErrorMessage({ data: { errorCode: "LEAK_SCAN_RUNNING", message: "running" } }), "running");
  assert.match(scanErrorMessage({ status: 500 }, { tier: "free" }), /your free scan was not used/);
  assert.match(scanErrorMessage({ status: 500 }, { tier: "pro" }), /your scan was not used/);
  // No answer: the scan may still finish, so never promise it was not used.
  for (const err of [{ isTransportError: true }, { isOffline: true }, { status: 408 }, { status: 504 }]) {
    assert.doesNotMatch(scanErrorMessage(err, { tier: "free" }), /not used/);
  }
});
