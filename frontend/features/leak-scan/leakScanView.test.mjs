import test from "node:test";
import assert from "node:assert/strict";
import { basisLine, datesNote, formatMoney, headline, leakCountLine, nextScanLine, offerLine, pickFiles, scanErrorMessage } from "./leakScanView.mjs";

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
  assert.equal(nextScanLine({ remaining: 0, nextScanAt: null }), "You've used your free scan.");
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
  assert.match(scanErrorMessage({ status: 500 }), /not used/);
});
