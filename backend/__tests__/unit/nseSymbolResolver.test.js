"use strict";

const { resolveSymbol, isKnownSymbol, NICKNAMES } = require("../../utils/nseSymbolResolver");

describe("resolveSymbol", () => {
  it.each([
    ["Hitachi Energy", "POWERINDIA"],
    ["Data Patterns (I)", "DATAPATTNS"],
    ["Vedanta", "VEDL"],
    ["HDFC Bank", "HDFCBANK"],
    ["Power Grid", "POWERGRID"],
    ["POWERGRID", "POWERGRID"],
    ["Voltas", "VOLTAS"],
    ["Infosys", "INFY"],
    ["L&T", "LT"],
    ["M&M", "M&M"],
    ["Tata Consultancy", "TCS"],
  ])("%s → %s", (printedName, expected) => {
    expect(resolveSymbol({ printedName })).toBe(expected);
  });

  it("never keeps a guessed ticker that belongs to another company", () => {
    expect(resolveSymbol({ printedName: "Hitachi Energy", modelSymbol: "HONAUT" })).toBe("POWERINDIA");
    expect(resolveSymbol({ printedName: "Zzqx Widgets", modelSymbol: "HONAUT" })).toBe("ZZQXWIDGETS");
  });

  it("keeps the AI's ticker when it fits the printed name", () => {
    // "Reliance" alone matches many companies; the AI's pick decides.
    expect(resolveSymbol({ printedName: "Reliance Power", modelSymbol: "RPOWER" })).toBe("RPOWER");
  });

  it("falls back to the AI's ticker only when no name was printed", () => {
    expect(resolveSymbol({ modelSymbol: "sbin" })).toBe("SBIN");
    expect(resolveSymbol({})).toBeNull();
  });

  it("knows real tickers", () => {
    expect(isKnownSymbol("POWERINDIA")).toBe(true);
    expect(isKnownSymbol("HITACHIENERGY")).toBe(false);
  });

  it("every nickname points at a listed ticker (re-check after a list refresh)", () => {
    for (const symbol of Object.values(NICKNAMES)) expect(isKnownSymbol(symbol)).toBe(true);
  });
});
