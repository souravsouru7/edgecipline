import { test } from "node:test";
import assert from "node:assert/strict";
import { indianRowKind, countIndianKinds, describeIndianKinds } from "./indianRowKind.mjs";
import { missingIndianFields } from "./indianMissingFields.mjs";

test("the server's tag wins", () => {
  assert.equal(indianRowKind({ instrumentType: "EQUITY", pair: "" }), "EQUITY");
  assert.equal(indianRowKind({ instrumentType: "OPTION" }), "OPTION");
});

test("untagged rows are read from what they show", () => {
  assert.equal(indianRowKind({ pair: "NIFTY 23500 PE" }), "OPTION");
  assert.equal(indianRowKind({ symbol: "NIFTY", strike: 23500 }), "OPTION");
  assert.equal(indianRowKind({ optionType: "CE" }), "OPTION");
  assert.equal(indianRowKind({ displayName: "Waaree Renewables" }), "EQUITY");
  assert.equal(indianRowKind({ pair: "CESC" }), null);
  assert.equal(indianRowKind(null), null);
});

test("counts a mixed screen and says it plainly", () => {
  const rows = [
    { instrumentType: "EQUITY", displayName: "Waaree Renewables" },
    { instrumentType: "OPTION", pair: "NIFTY 23500 PE" },
    { instrumentType: "OPTION", pair: "NIFTY 23300 CE" },
  ];
  const counts = countIndianKinds(rows);
  assert.deepEqual(counts, { options: 2, stocks: 1, mixed: true });
  assert.equal(describeIndianKinds(counts), "2 options and 1 stock");
  assert.equal(describeIndianKinds({ options: 1, stocks: 2 }), "1 option and 2 stocks");
});

test("a single-kind screen is not mixed; unknown rows take the page's kind", () => {
  assert.equal(countIndianKinds([{ pair: "NIFTY 23500 PE" }, { profit: "10" }]).mixed, false);
  assert.equal(countIndianKinds([{ profit: "10" }], "EQUITY").stocks, 1);
  assert.equal(countIndianKinds([]).mixed, false);
});

test("missing fields on a mixed screen: expiry only counts option rows", () => {
  const rows = [
    { instrumentType: "EQUITY", stockSymbol: "", sharesQty: "", entryPrice: "", exitPrice: "", profit: "16104.6" },
    { instrumentType: "OPTION", pair: "NIFTY 23500 PE", quantity: "", entryPrice: "", exitPrice: "", profit: "425.75", expiryDate: "2026-09-29" },
    { instrumentType: "OPTION", pair: "NIFTY 23300 CE", quantity: "", entryPrice: "", exitPrice: "", profit: "3139.5", expiryDate: "" },
  ];
  const missing = missingIndianFields(rows, { isEquity: false });
  const byLabel = Object.fromEntries(missing.map((f) => [f.label, f.missing]));
  assert.equal(byLabel.Quantity, 3);
  assert.equal(byLabel["Entry price"], 3);
  assert.equal(byLabel["Expiry date"], 1);
  assert.equal(missing.filter((f) => f.label === "Quantity").length, 1);
});

test("a stock row with shares filled is not asked for quantity", () => {
  const rows = [{ instrumentType: "EQUITY", sharesQty: "50", entryPrice: "100", exitPrice: "110", profit: "500" }];
  assert.deepEqual(missingIndianFields(rows, { isEquity: false }), []);
});
