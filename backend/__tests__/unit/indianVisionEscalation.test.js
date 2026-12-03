"use strict";

// Indian screenshot reads: the sanity checks, and the careful second read that
// runs only when the fast first read fails them.

jest.mock("../../config", () => ({
  appConfig: {
    ai: {
      geminiApiKey: "test-key",
      geminiTradeModel: "gemini-3.5-flash",
      geminiModel: "gemini-3.5-flash",
      openaiApiKey: null,
      featureModels: {},
      visionEscalation: { enabled: true, thinkingBudget: 2048 },
    },
  },
}));

jest.mock("../../middleware/timeout", () => ({
  withTimeout: (p) => p,
  TIMEOUT_CONFIG: { aiTimeout: 45000 },
}));

jest.mock("../../utils/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock("../../utils/geminiCircuit", () => ({
  guardedCall: ({ call }) => call({ onAttempts: () => {} }),
}));

jest.mock("../../utils/aiUsage", () => ({
  recordAiUsage: jest.fn(),
  readOpenAiUsage: jest.fn(),
}));

const mockResponses = [];
const mockModelConfigs = [];
jest.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: jest.fn().mockImplementation(() => ({
    getGenerativeModel: (config) => {
      mockModelConfigs.push(config);
      return {
        generateContent: async () => {
          const next = mockResponses.shift();
          return { response: { text: () => JSON.stringify(next) } };
        },
      };
    },
  })),
}));

const { checkIndianExtraction } = require("../../utils/indianExtractionChecks");
const { extractTradeFromImage, toIsoDateOrNull } = require("../../services/aiExtractionService");

const opt = (over = {}) => ({
  pair: "NIFTY 24200 CE",
  underlying: "NIFTY",
  optionType: "CE",
  strikePrice: 24200,
  quantity: 75,
  entryPrice: null,
  exitPrice: null,
  profit: 520,
  productType: "INTRADAY",
  ...over,
});

describe("checkIndianExtraction", () => {
  it("passes a clean options result", () => {
    const result = { ...opt(), trades: [opt(), opt({ pair: "NIFTY 24300 CE", strikePrice: 24300, profit: -100 })] };
    expect(checkIndianExtraction(result)).toEqual([]);
  });

  it("flags a strike off the index step", () => {
    const problems = checkIndianExtraction({ trades: [opt({ pair: "NIFTY 24230 CE", strikePrice: 24230 })] });
    expect(problems.join()).toMatch(/off the 50 step/);
  });

  it("flags rows that do not add up to the screen total", () => {
    const problems = checkIndianExtraction({ screenTotal: 900, trades: [opt({ profit: 520 }), opt({ pair: "NIFTY 24300 CE", strikePrice: 24300, profit: 338 })] });
    expect(problems.join()).toMatch(/screen total/);
  });

  it("accepts a total within rounding", () => {
    const problems = checkIndianExtraction({ screenTotal: 858.4, trades: [opt({ profit: 520 }), opt({ pair: "NIFTY 24300 CE", strikePrice: 24300, profit: 338 })] });
    expect(problems).toEqual([]);
  });

  it("flags P&L that does not match the prices", () => {
    const row = opt({ type: "BUY", entryPrice: 100, exitPrice: 120, quantity: 75, profit: 15000 });
    expect(checkIndianExtraction({ trades: [row] }).join()).toMatch(/does not match prices/);
  });

  it("accepts a short option trade whose P&L matches", () => {
    const row = opt({ type: "SELL", entryPrice: 120, exitPrice: 100, quantity: 75, profit: 1460 });
    expect(checkIndianExtraction({ trades: [row] })).toEqual([]);
  });

  it("flags duplicate rows and missing P&L", () => {
    const problems = checkIndianExtraction({ trades: [opt(), opt(), opt({ pair: "NIFTY 24300 CE", strikePrice: 24300, profit: null })] });
    expect(problems.join()).toMatch(/duplicate rows/);
    expect(problems.join()).toMatch(/P&L missing/);
  });

  it("checks equity rows by stock and shares", () => {
    const ok = { stockSymbol: "POWERGRID", profit: 1554.6, sharesQty: null };
    expect(checkIndianExtraction({ trades: [ok] }, { isEquity: true })).toEqual([]);
    const bad = { stockSymbol: null, profit: 10 };
    expect(checkIndianExtraction({ trades: [bad] }, { isEquity: true }).join()).toMatch(/stock missing/);
  });

  it("flags a stock NSE doesn't list, except on BSE", () => {
    const misread = { stockSymbol: "HITACHIENERGY", profit: 2065 };
    expect(checkIndianExtraction({ trades: [misread] }, { isEquity: true }).join()).toMatch(/not on NSE list/);
    expect(checkIndianExtraction({ trades: [{ ...misread, exchange: "BSE" }] }, { isEquity: true })).toEqual([]);
  });

  it("reports no rows for an empty result", () => {
    expect(checkIndianExtraction(null)).toEqual(["no rows"]);
  });
});

describe("toIsoDateOrNull", () => {
  it("keeps real dates only", () => {
    expect(toIsoDateOrNull("2026-11-28")).toBe("2026-11-28");
    expect(toIsoDateOrNull("2026-02-30")).toBeNull();
    expect(toIsoDateOrNull("28 Nov")).toBeNull();
    expect(toIsoDateOrNull("2099-01-01", { notFuture: true })).toBeNull();
    expect(toIsoDateOrNull("2099-01-01")).toBe("2099-01-01");
  });
});

describe("extractTradeFromImage", () => {
  beforeEach(() => {
    mockResponses.length = 0;
    mockModelConfigs.length = 0;
  });

  const call = (over = {}) => extractTradeFromImage(null, {
    marketType: "Indian_Market",
    tradeSubType: "OPTION",
    imageBuffer: Buffer.from("img"),
    imageMimeType: "image/png",
    ...over,
  });

  it("reads once when the first result passes the checks", async () => {
    mockResponses.push({ ...opt(), trades: [opt()] });
    const result = await call();
    expect(result.trades).toHaveLength(1);
    expect(mockModelConfigs).toHaveLength(1);
  });

  it("reads again with thinking on when the first result fails, and uses the better one", async () => {
    const bad = opt({ pair: "NIFTY 24230 CE", strikePrice: 24230 });
    const good = opt({ type: "SELL", expiry: "2026-12-30", tradeDate: "2026-11-28" });
    mockResponses.push({ ...bad, trades: [bad] }, { ...good, trades: [good] });

    const result = await call();

    expect(mockModelConfigs).toHaveLength(2);
    expect(mockModelConfigs[0].generationConfig.thinkingConfig).toEqual({ thinkingBudget: 0 });
    expect(mockModelConfigs[1].generationConfig.thinkingConfig).toEqual({ thinkingBudget: 2048 });
    expect(mockModelConfigs[1].generationConfig.maxOutputTokens).toBe(8192);
    expect(result.strikePrice).toBe(24200);
    expect(result.trades[0]).toMatchObject({ type: "SELL", expiry: "2026-12-30", tradeDate: "2026-11-28" });
  });

  it("keeps the first result when the second read is worse", async () => {
    const firstRow = opt({ pair: "NIFTY 24230 CE", strikePrice: 24230 });
    const worse = { trades: [{ pair: null, profit: null }] };
    mockResponses.push({ ...firstRow, trades: [firstRow] }, worse);
    const result = await call();
    expect(mockModelConfigs).toHaveLength(2);
    expect(result.strikePrice).toBe(24230);
  });

  it("skips the second read when there is no time left", async () => {
    const bad = opt({ pair: "NIFTY 24230 CE", strikePrice: 24230 });
    mockResponses.push({ ...bad, trades: [bad] });
    await call({ budgetMs: 5_000 });
    expect(mockModelConfigs).toHaveLength(1);
  });

  it("saves the real ticker when the AI guesses the wrong one (Groww 'Hitachi Energy' read as HONAUT)", async () => {
    const row = { stockSymbol: "HONAUT", displayName: "Hitachi Energy", profit: 2065, productType: "INTRADAY", broker: "Groww" };
    mockResponses.push({ ...row, trades: [row] });
    const result = await call({ tradeSubType: "EQUITY" });
    expect(mockModelConfigs).toHaveLength(1);
    expect(result).toMatchObject({ stockSymbol: "POWERINDIA", displayName: "Hitachi Energy", profit: 2065, entryPrice: null, sharesQty: null });
    expect(result.trades[0].stockSymbol).toBe("POWERINDIA");
  });

  it("never reads Forex twice", async () => {
    mockResponses.push({ pair: "EURUSD", type: "BUY", profit: null });
    await call({ marketType: "Forex", tradeSubType: undefined });
    expect(mockModelConfigs).toHaveLength(1);
    expect(mockModelConfigs[0].generationConfig.maxOutputTokens).toBe(2048);
  });
});
