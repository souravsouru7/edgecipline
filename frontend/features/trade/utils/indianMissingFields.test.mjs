import { test } from "node:test";
import assert from "node:assert/strict";
import { missingIndianFields } from "./indianMissingFields.mjs";

const labels = (list) => list.map((f) => f.label);

test("closed Positions row: quantity, prices and expiry are missing", () => {
  const row = { pair: "NIFTY 24200 CE", quantity: "0", entryPrice: "", exitPrice: "", profit: "520", expiryDate: "", _dateAutoFilled: false };
  assert.deepEqual(labels(missingIndianFields([row])), ["Quantity", "Entry price", "Exit price", "Expiry date"]);
});

test("complete Tradebook row: nothing missing", () => {
  const row = { quantity: "75", entryPrice: "120.5", exitPrice: "140", expiryDate: "2026-12-30", _dateAutoFilled: false };
  assert.deepEqual(missingIndianFields([row]), []);
});

test("auto-filled date is listed", () => {
  const row = { quantity: "75", entryPrice: "120", exitPrice: "140", expiryDate: "2026-12-30", _dateAutoFilled: true };
  assert.deepEqual(labels(missingIndianFields([row])), ["Trade date"]);
});

test("multi-row counts", () => {
  const full = { quantity: "75", entryPrice: "120", exitPrice: "140", expiryDate: "2026-12-30" };
  const closed = { ...full, entryPrice: "0.00", exitPrice: "" };
  const result = missingIndianFields([full, closed, closed, closed]);
  assert.deepEqual(result, [
    { key: "entryPrice", label: "Entry price", missing: 3, total: 4 },
    { key: "exitPrice", label: "Exit price", missing: 3, total: 4 },
  ]);
});

test("equity uses shares or quantity, and no expiry", () => {
  assert.deepEqual(missingIndianFields([{ sharesQty: "", quantity: "10", entryPrice: "296", exitPrice: "301" }], { isEquity: true }), []);
  assert.deepEqual(labels(missingIndianFields([{ sharesQty: "", entryPrice: "", exitPrice: "301" }], { isEquity: true })), ["Quantity", "Entry price"]);
});

test("no rows, no list", () => {
  assert.deepEqual(missingIndianFields([]), []);
  assert.deepEqual(missingIndianFields(null), []);
});
