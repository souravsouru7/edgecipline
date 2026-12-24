"use strict";

const { lotSizeFor, settleLots, settleLotsOnEdit, unitsAsLots } = require("../../utils/indianLots");

const nifty = (extra = {}) => ({
  pair: "NIFTY 26000 CE", underlying: "NIFTY", type: "BUY", expiryDate: "2026-12-29",
  tradeDate: "2026-12-22", quantity: 1, lotSize: 65, entryPrice: 100, exitPrice: 110, ...extra,
});

describe("lotSizeFor", () => {
  it.each([
    ["NIFTY", 65], ["nifty 50", 65], ["NIFTY 26000 CE", 65],
    ["BANKNIFTY", 30], ["BANK NIFTY", 30], ["BANK NIFTY 52000 PE", 30],
    ["FINNIFTY", 60], ["FIN NIFTY", 60], ["MIDCPNIFTY", 120], ["MIDCP NIFTY", 120],
    ["NIFTYNXT50", 25], ["NIFTY NEXT 50", 25], ["BANKEX", 30], ["SENSEX", 20], ["SENSEX 85000 CE", 20],
  ])("%s → %i", (name, size) => expect(lotSizeFor(name, "2026-12-22")).toBe(size));

  it.each(["RELIANCE", "RELIANCE 1400 CE", "SENSEX50", "SENSEX 50", "", null, undefined])(
    "%s is unknown", (name) => expect(lotSizeFor(name, "2026-12-22")).toBeNull()
  );

  it("SENSEX is 20 up to December 2026 and 25 from January 2027 expiries", () => {
    expect(lotSizeFor("SENSEX", "2026-12-31")).toBe(20);
    expect(lotSizeFor("SENSEX", "2027-01-01")).toBe(25);
    expect(lotSizeFor("SENSEX", new Date("2027-01-07T00:00:00Z"))).toBe(25);
  });
});

describe("settleLots (new trades)", () => {
  it("corrects the size an installed older app sends", () => {
    expect(settleLots(nifty({ lotSize: 25 }), { profit: 250 })).toEqual({ lotSize: 65 });
    expect(settleLots(nifty({ lotSize: "25" }))).toEqual({ lotSize: 65 });
    expect(settleLots({ pair: "BANK NIFTY 52000 CE", underlying: "BANK NIFTY", quantity: 2, lotSize: 15, expiryDate: "2026-12-29" })).toEqual({ lotSize: 30 });
  });
  it("fills in a missing size and keeps the right one or the trader's own", () => {
    expect(settleLots(nifty({ lotSize: undefined }))).toEqual({ lotSize: 65 });
    expect(settleLots(nifty())).toEqual({});
    expect(settleLots(nifty({ lotSize: 75 }))).toEqual({});
  });
  it("uses the expiry, not the trade date, for SENSEX", () => {
    const t = { underlying: "SENSEX", quantity: 1, lotSize: 10, tradeDate: "2026-12-24" };
    expect(settleLots({ ...t, expiryDate: "2026-12-31" })).toEqual({ lotSize: 20 });
    expect(settleLots({ ...t, expiryDate: "2027-01-07" })).toEqual({ lotSize: 25 });
    expect(settleLots(t)).toEqual({ lotSize: 20 });
  });
  it("leaves stock options alone", () => {
    expect(settleLots({ pair: "RELIANCE 1400 CE", underlying: "RELIANCE", quantity: 1, lotSize: 500 })).toEqual({});
  });
});

describe("unitsAsLots", () => {
  const units = nifty({ quantity: 65, lotSize: 25, entryPrice: 103.25, exitPrice: 234.95 });
  it("65 units are 1 lot when the prices prove it", () => {
    expect(unitsAsLots(units, { profit: 8560.5 })).toEqual({ quantity: 1, lotSize: 65 });
    expect(unitsAsLots({ ...units, type: "SELL" }, { profit: -8560.5 })).toEqual({ quantity: 1, lotSize: 65 });
    expect(unitsAsLots({ ...units, quantity: 130 }, { profit: 17100 })).toEqual({ quantity: 2, lotSize: 65 });
  });
  it("65 real lots stay 65 lots", () => {
    expect(unitsAsLots(nifty({ quantity: 65 }), { profit: 42250 })).toBeNull();
    expect(unitsAsLots(nifty({ quantity: 65, lotSize: 25 }), { profit: 16250 })).toBeNull();
  });
  it("without prices, only a screenshot's quantity is known to be units", () => {
    const bare = nifty({ quantity: 130, entryPrice: null, exitPrice: null });
    expect(unitsAsLots(bare, { profit: 900, fromScreenshot: true })).toEqual({ quantity: 2, lotSize: 65 });
    expect(unitsAsLots(bare, { profit: 900 })).toBeNull();
  });
  it("never guesses: not whole lots, no quantity, flat price or a stock", () => {
    for (const quantity of [10, 0, null, 100]) {
      expect(unitsAsLots(nifty({ quantity, entryPrice: null }), { profit: 900, fromScreenshot: true })).toBeNull();
    }
    expect(unitsAsLots(nifty({ quantity: 65, exitPrice: 100 }), { profit: 0 })).toBeNull();
    expect(unitsAsLots({ pair: "TCS 4000 CE", quantity: 175 }, { profit: 10, fromScreenshot: true })).toBeNull();
  });
});

describe("settleLotsOnEdit", () => {
  const typed = nifty({ lotSize: 25, profit: 250 });
  it("keeps the saved size when the contract is the same", () => {
    expect(settleLotsOnEdit({ notes: "x", lotSize: 25, quantity: 1, underlying: "NIFTY" }, typed).lots).toEqual({});
    expect(settleLotsOnEdit({ quantity: 3 }, typed).lots).toEqual({});
  });
  it("takes the new size when the index changes", () => {
    const bank = { underlying: "BANK NIFTY", pair: "BANK NIFTY 52000 CE" };
    expect(settleLotsOnEdit(bank, typed).lots).toEqual({ lotSize: 30 });
    expect(settleLotsOnEdit({ ...bank, lotSize: 15 }, typed).lots).toEqual({ lotSize: 30 });
    expect(settleLotsOnEdit({ ...bank, lotSize: 35 }, typed).lots).toEqual({});
  });
  it("takes the new size when a SENSEX expiry moves into 2027", () => {
    const t = { underlying: "SENSEX", pair: "SENSEX 85000 CE", quantity: 1, lotSize: 20, expiryDate: new Date("2026-12-31") };
    expect(settleLotsOnEdit({ expiryDate: "2027-01-07", lotSize: 20 }, t).lots).toEqual({ lotSize: 25 });
  });
  it("turns a screenshot trade's units into lots, also when units come back changed", () => {
    const shot = nifty({ quantity: 65, lotSize: 25, entryPrice: 103.25, exitPrice: 234.95, profit: 8560.5, ocrJobId: "j" });
    expect(settleLotsOnEdit({ quantity: 65, lotSize: 25 }, shot).lots).toEqual({ quantity: 1, lotSize: 65 });
    expect(settleLotsOnEdit({ quantity: 130, lotSize: 25 }, shot).lots).toEqual({ quantity: 2, lotSize: 65 });
    expect(settleLotsOnEdit({ quantity: 2, lotSize: 65 }, shot).lots).toEqual({});
    expect(settleLotsOnEdit({ quantity: 1, lotSize: 65 }, shot).saved).toMatchObject({ quantity: 1, lotSize: 65 });
  });
});
