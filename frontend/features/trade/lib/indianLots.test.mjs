// The app's lot sizes must equal the server's: both files run on the same cases.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import * as app from "./indianLots.mjs";

const server = createRequire(import.meta.url)("../../../../backend/utils/indianLots.js");

test("the app and the server have the same list", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(app.INDEX_LOTS)), JSON.parse(JSON.stringify(server.INDEX_LOTS)));
});

test("the app and the server read a trade the same way", () => {
  const names = ["NIFTY", "BANK NIFTY", "BANKNIFTY 52000 CE", "FIN NIFTY", "MIDCPNIFTY", "SENSEX", "SENSEX 50", "BANKEX", "NIFTY NEXT 50", "TCS", ""];
  for (const name of names) for (const day of ["2026-12-31", "2027-01-01", new Date("2026-06-30"), "not a date"]) {
    assert.equal(app.lotSizeFor(name, day), server.lotSizeFor(name, day), `${name} ${day}`);
  }
  for (const quantity of [0, 1, 10, 65, "130", null]) for (const exitPrice of [null, 100, 234.95]) for (const fromScreenshot of [true, false]) {
    const t = { pair: "NIFTY 25850 CE", quantity, entryPrice: 103.25, exitPrice, profit: 8560.5, expiryDate: "2026-12-15" };
    assert.deepEqual(app.unitsAsLots(t, { fromScreenshot }), server.unitsAsLots(t, { fromScreenshot }));
  }
});

test("screenshot review: the size follows the symbol as it is typed", () => {
  const t = { pair: "NIFTY 26000 CE", lotSize: "65", expiryDate: "2026-12-29" };
  assert.equal(app.followLotSize(t, { ...t, pair: "BANKNIFTY 52000 CE" }), "30");
  assert.equal(app.followLotSize(t, { ...t, pair: "NIFTY 26050 CE" }), "65");
  assert.equal(app.followLotSize(t, { ...t, lotSize: "" }), "");
  assert.equal(app.followLotSize({ pair: "TC", lotSize: "175" }, { pair: "TCS", lotSize: "175" }), "175");
});
