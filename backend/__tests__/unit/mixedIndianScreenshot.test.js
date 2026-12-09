// A broker Positions screen can list option rows and stock rows together.
// Every row must survive, sorted by what it shows — never by the upload page.

const { mapIndianVisionResult, normalizeProductType } = require("../../services/aiExtractionService");
const { withCrossKindRows, inferIndianTradeSubType } = require("../../services/tradeProcessingService");
const { checkIndianExtraction } = require("../../utils/indianExtractionChecks");
const { classifyIndianRow, splitIndianRows, looksLikeIndexOrOption } = require("../../utils/indianRowKind");

// The screenshot from the bug report: one MTF stock, two intraday options.
const MIXED = {
  screenTotal: 19669.85,
  trades: [
    { kind: "EQUITY", displayName: "Waaree Renewables", stockSymbol: null, exchange: "NSE", sharesQty: null, quantity: 0, entryPrice: null, exitPrice: null, profit: 16104.6, productType: "MTF" },
    { kind: "OPTION", pair: "NIFTY 23500 PE", underlying: "NIFTY", strikePrice: 23500, optionType: "PE", expiry: "2026-09-29", quantity: 0, entryPrice: null, exitPrice: null, profit: 425.75, productType: "INTRADAY" },
    { kind: "OPTION", pair: "NIFTY 23300 CE", underlying: "NIFTY", strikePrice: 23300, optionType: "CE", expiry: "2026-09-29", quantity: 0, entryPrice: null, exitPrice: null, profit: 3139.5, productType: "INTRADAY" },
  ],
};

describe("classifyIndianRow", () => {
  test("a strike or CE/PE means option, even if the model said stock", () => {
    expect(classifyIndianRow({ kind: "EQUITY", pair: "NIFTY 23500 PE" })).toBe("OPTION");
    expect(classifyIndianRow({ kind: "EQUITY", strikePrice: 48000 })).toBe("OPTION");
    expect(classifyIndianRow({ optionType: "CE" })).toBe("OPTION");
    expect(classifyIndianRow({ pair: "BANKNIFTY 48000CE" })).toBe("OPTION");
  });

  test("a plain stock is equity, with or without the model's label", () => {
    expect(classifyIndianRow({ kind: "EQUITY", displayName: "Waaree Renewables" })).toBe("EQUITY");
    expect(classifyIndianRow({ displayName: "Tata Power" })).toBe("EQUITY");
    expect(classifyIndianRow({ stockSymbol: "RELIANCE" })).toBe("EQUITY");
  });

  test("a stock whose name merely contains CE/PE letters stays equity", () => {
    expect(classifyIndianRow({ displayName: "Pace Digitek" })).toBe("EQUITY");
    expect(classifyIndianRow({ displayName: "CESC" })).toBe("EQUITY");
  });

  test("a row showing nothing either way is unknown", () => {
    expect(classifyIndianRow({ profit: 100 })).toBeNull();
    expect(classifyIndianRow(null)).toBeNull();
  });
});

describe("splitIndianRows", () => {
  test("keeps the asked-for kind primary when the screen has it", () => {
    const rows = [{ instrumentType: "EQUITY" }, { instrumentType: "OPTION" }];
    const out = splitIndianRows(rows, "OPTION");
    expect(out.primaryKind).toBe("OPTION");
    expect(out.primary).toHaveLength(1);
    expect(out.other).toHaveLength(1);
  });

  test("switches when the screen has none of the asked-for kind", () => {
    const out = splitIndianRows([{ instrumentType: "OPTION" }, { instrumentType: "OPTION" }], "EQUITY");
    expect(out.primaryKind).toBe("OPTION");
    expect(out.primary).toHaveLength(2);
    expect(out.other).toHaveLength(0);
  });
});

describe("mapIndianVisionResult on a mixed screen", () => {
  test("uploaded from the options page: 2 options primary, the stock kept aside", () => {
    const out = mapIndianVisionResult(MIXED, { requestedKind: "OPTION" });
    expect(out.primaryKind).toBe("OPTION");
    expect(out.trades.map((t) => t.pair)).toEqual(["NIFTY 23500 PE", "NIFTY 23300 CE"]);
    expect(out.trades.every((t) => t.instrumentType === "OPTION")).toBe(true);
    expect(out.otherTrades).toHaveLength(1);
    expect(out.otherTrades[0]).toMatchObject({
      instrumentType: "EQUITY",
      displayName: "Waaree Renewables",
      profit: 16104.6,
      productType: "MTF",
      entryPrice: null,
      exitPrice: null,
    });
    // Top-level fields are the first primary row.
    expect(out.pair).toBe("NIFTY 23500 PE");
    expect(out.screenTotal).toBe(19669.85);
  });

  test("uploaded from the stocks page: the stock primary, both options kept", () => {
    const out = mapIndianVisionResult(MIXED, { requestedKind: "EQUITY" });
    expect(out.primaryKind).toBe("EQUITY");
    expect(out.trades).toHaveLength(1);
    expect(out.trades[0].displayName).toBe("Waaree Renewables");
    expect(out.otherTrades.map((t) => t.strikePrice)).toEqual([23500, 23300]);
    expect(out.otherTrades[0].expiry).toBe("2026-09-29");
  });

  test("a single-kind screen has no other rows", () => {
    const out = mapIndianVisionResult({ trades: [MIXED.trades[1]] }, { requestedKind: "OPTION" });
    expect(out.otherTrades).toEqual([]);
    expect(out.trades).toHaveLength(1);
  });

  test("no trades array: the top-level row is classified on its own", () => {
    const out = mapIndianVisionResult({ displayName: "Tata Power", profit: 50 }, { requestedKind: "OPTION" });
    expect(out.primaryKind).toBe("EQUITY");
    expect(out.instrumentType).toBe("EQUITY");
    expect(out.trades).toEqual([]);
  });

  test("never fills a price the screen did not show", () => {
    const out = mapIndianVisionResult(MIXED, { requestedKind: "OPTION" });
    for (const row of [...out.trades, ...out.otherTrades]) {
      expect(row.entryPrice).toBeNull();
      expect(row.exitPrice).toBeNull();
    }
  });
});

describe("normalizeProductType", () => {
  test("MTF stays MTF; delivery and intraday as before", () => {
    expect(normalizeProductType("MTF")).toBe("MTF");
    expect(normalizeProductType("mtf")).toBe("MTF");
    expect(normalizeProductType("DELIVERY")).toBe("DELIVERY");
    expect(normalizeProductType("INTRADAY")).toBe("INTRADAY");
    expect(normalizeProductType(undefined)).toBe("INTRADAY");
  });
});

describe("checkIndianExtraction on a mixed screen", () => {
  test("rows of both kinds add up to the screen total", () => {
    const out = mapIndianVisionResult(MIXED, { requestedKind: "OPTION" });
    const problems = checkIndianExtraction(out, { isEquity: false });
    expect(problems.filter((p) => /add up/.test(p))).toEqual([]);
  });

  test("an option row is not asked for a stock name, nor a stock for a strike", () => {
    const out = mapIndianVisionResult(MIXED, { requestedKind: "EQUITY" });
    const problems = checkIndianExtraction(out, { isEquity: true });
    expect(problems.filter((p) => /strike|CE\/PE/.test(p))).toEqual([]);
    expect(problems.filter((p) => /row [23]: stock missing/.test(p))).toEqual([]);
  });

  test("a missing row still breaks the total", () => {
    const out = mapIndianVisionResult({ ...MIXED, trades: MIXED.trades.slice(1) }, { requestedKind: "OPTION" });
    expect(checkIndianExtraction(out).some((p) => /add up/.test(p))).toBe(true);
  });
});

describe("withCrossKindRows", () => {
  const vision = mapIndianVisionResult(MIXED, { requestedKind: "OPTION" });
  const optionRows = [
    { symbol: "NIFTY", strike: 23500, optionType: "PE", pnl: 425.75, tradeType: "INTRADAY" },
    { symbol: "NIFTY", strike: 23300, optionType: "CE", pnl: 3139.5, tradeType: "INTRADAY" },
  ];

  test("options primary: the stock is added, tagged equity, MTF held as delivery", () => {
    const rows = withCrossKindRows({ parsedTrade: {}, parsedTrades: optionRows, crossKindRows: vision.otherTrades, primaryKind: "OPTION" });
    expect(rows).toHaveLength(3);
    expect(rows.slice(0, 2).every((r) => r.instrumentType === "OPTION")).toBe(true);
    expect(rows[2]).toMatchObject({
      instrumentType: "EQUITY",
      segment: "EQUITY",
      profit: 16104.6,
      tradeType: "DELIVERY",
      isMtf: true,
    });
    expect(rows[2].entryPrice).toBeUndefined();
  });

  test("stocks primary: the options are added in the option row shape", () => {
    const stockVision = mapIndianVisionResult(MIXED, { requestedKind: "EQUITY" });
    const stockRows = [{ stockSymbol: "WAAREE", profit: 16104.6, instrumentType: "EQUITY", tradeType: "DELIVERY" }];
    const rows = withCrossKindRows({ parsedTrade: {}, parsedTrades: stockRows, crossKindRows: stockVision.otherTrades, primaryKind: "EQUITY", broker: "Dhan" });
    expect(rows).toHaveLength(3);
    expect(rows[1]).toMatchObject({ instrumentType: "OPTION", symbol: "NIFTY", strike: 23500, optionType: "PE", pnl: 425.75, tradeType: "INTRADAY", expiryDate: "2026-09-29", broker: "Dhan" });
  });

  test("a single primary trade with no row list is turned into a row", () => {
    const rows = withCrossKindRows({
      parsedTrade: { pair: "NIFTY 23500 PE", underlying: "NIFTY", strikePrice: 23500, optionType: "PE", profit: 425.75 },
      parsedTrades: [],
      crossKindRows: vision.otherTrades,
      primaryKind: "OPTION",
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ instrumentType: "OPTION", symbol: "NIFTY", strike: 23500, pnl: 425.75 });
  });

  test("nothing of the other kind: rows are returned untouched", () => {
    expect(withCrossKindRows({ parsedTrades: optionRows, crossKindRows: [], primaryKind: "OPTION" })).toBe(optionRows);
  });
});

describe("inferIndianTradeSubType", () => {
  test("follows the vision split instead of 'any option row wins'", () => {
    const stockFirst = mapIndianVisionResult(MIXED, { requestedKind: "EQUITY" });
    expect(inferIndianTradeSubType(stockFirst)).toBe("EQUITY");
  });
});

describe("looksLikeIndexOrOption", () => {
  test("drops OCR stock lines that are really option or index names", () => {
    expect(looksLikeIndexOrOption({ stockSymbol: "NIFTY" })).toBe(true);
    expect(looksLikeIndexOrOption({ pair: "NIFTY 23500 PE" })).toBe(true);
    expect(looksLikeIndexOrOption({ stockSymbol: "BANKNIFTY" })).toBe(true);
    expect(looksLikeIndexOrOption({ stockSymbol: "WAAREERTL" })).toBe(false);
    expect(looksLikeIndexOrOption({ stockSymbol: "NIFTYBEES" })).toBe(false);
  });
});
