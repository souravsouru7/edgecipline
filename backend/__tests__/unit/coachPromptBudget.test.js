"use strict";

// Coach cost controls: output cap, trimmed history and the compact snapshot
// switch. Keeps each question under ~2,000 input tokens.

jest.mock("../../config/redis", () => ({
  client: { get: jest.fn(), set: jest.fn(), del: jest.fn() },
  isRedisReady: jest.fn(() => false),
}));
jest.mock("../../utils/logger", () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const { appConfig } = require("../../config");
const coachChatService = require("../../services/coachChatService");
const { buildModelInput } = require("../../services/coachPromptService");

describe("coach generation config", () => {
  it("defaults to a 2,048-token output cap with the 512 thinking cap", () => {
    // 1,200 cut answers mid-sentence: the model thinks ~750 tokens anyway.
    expect(appConfig.ai.coachMaxOutputTokens).toBe(2048);
    const cfg = coachChatService.buildGenerationConfig("gemini-3.6-flash", 512, 1200);
    expect(cfg.maxOutputTokens).toBe(1200);
    expect(cfg.thinkingConfig).toEqual({ thinkingBudget: 512 });
  });

  it("never lets the cap leave less than 512 tokens for the answer", () => {
    expect(coachChatService.buildGenerationConfig("gemini-3.6-flash", 1024, 600).maxOutputTokens).toBe(1536);
  });

  it("sends 4 turns of history by default", () => {
    expect(coachChatService.HISTORY_TURNS).toBe(4);
  });
});

describe("trimHistoryForModel", () => {
  const long = "x".repeat(900);
  const history = [
    { role: "user", content: long },
    { role: "assistant", content: long },
    { role: "assistant", content: "short" },
  ];

  it("cuts older coach answers but keeps the trader's messages whole", () => {
    const out = coachChatService.trimHistoryForModel(history, 600);
    expect(out[0].content).toHaveLength(900);
    expect(out[1].content).toHaveLength(601);
    expect(out[1].content.endsWith("…")).toBe(true);
    expect(out[2].content).toBe("short");
    expect(history[1].content).toHaveLength(900);
  });

  it("does not cut answers when the limit is 0", () => {
    expect(coachChatService.trimHistoryForModel(history, 0)).toEqual(history);
  });

  it("keeps the last 4 turns and only the trader's own older messages, short", () => {
    const thread = [];
    for (let i = 1; i <= 7; i += 1) {
      thread.push({ role: "user", content: `rule ${i} ${"y".repeat(i === 1 ? 400 : 0)}` });
      thread.push({ role: "assistant", content: `answer ${i}` });
    }
    const out = coachChatService.trimHistoryForModel(thread, 600, 4);
    expect(out).toHaveLength(2 + 8);
    expect(out[0].role).toBe("user");
    expect(out[0].content).toMatch(/^Earlier in this chat I said:\n- rule 1 y+…\n- rule 2\n- rule 3$/);
    expect(out[0].content).not.toMatch(/answer/);
    expect(out[1].role).toBe("assistant");
    expect(out[2].content).toBe("rule 4 ");
    expect(out.at(-1).content).toBe("answer 7");
  });
});

describe("contextForModel", () => {
  const full = { market: "Forex", currencySymbol: "$", generatedAt: "2026-12-06T00:00:00Z", recentTrades: [{ pair: "EURUSD" }], summary: { totalTrades: 3 }, tradePool: [] };
  const original = appConfig.ai.coachContextMode;
  afterEach(() => { appConfig.ai.coachContextMode = original; });

  it("sends the summary text and picked trades by default", () => {
    expect(original).toBe("compact");
    const params = coachChatService.contextForModel(full, "hi");
    expect(params.contextText).toMatch(/All trades: 3 trades/);
    expect(params.tradesText).toBe("No trades logged yet.");
    expect(params.context).toBeUndefined();
  });

  it("sends the old JSON snapshot, without the pool, when COACH_CONTEXT_MODE=full", () => {
    appConfig.ai.coachContextMode = "full";
    const params = coachChatService.contextForModel(full, "hi");
    expect(params.context.recentTrades).toHaveLength(1);
    expect(params.context.tradePool).toBeUndefined();
    expect(params.context.summary).toBeUndefined();
  });
});

describe("buildModelInput", () => {
  it("puts the picked trades with the question, after the history", () => {
    const input = buildModelInput({ contextText: "Market: Forex.", tradesText: "TRADES", history: [{ role: "user", content: "earlier" }], nextUserMessage: "q" });
    expect(input.contents[0].parts[0].text).toMatch(/^Trader Context:\nMarket: Forex\./);
    expect(input.contents.at(-1).parts[0].text).toBe("TRADES\n\nMy question: q");
  });

  it("leaves the snapshot timestamp out so the prompt prefix stays stable", () => {
    const a = buildModelInput({ context: { market: "Forex", generatedAt: "1" }, nextUserMessage: "q" });
    const b = buildModelInput({ context: { market: "Forex", generatedAt: "2" }, nextUserMessage: "q" });
    expect(a).toEqual(b);
    expect(a.contents[0].parts[0].text).not.toMatch(/generatedAt/);
  });
});

describe("toLastSentence", () => {
  it("drops a half sentence left by a reply that hit its cap", () => {
    const text = "Your win rate is 41.7% over 96 trades. Frustrated trades cost you -$690.54. Tomorrow, stop after two los";
    expect(coachChatService.toLastSentence(text)).toBe("Your win rate is 41.7% over 96 trades. Frustrated trades cost you -$690.54.");
  });

  it("keeps the text when there is no full sentence to keep", () => {
    expect(coachChatService.toLastSentence("short cut no end")).toBe("short cut no end");
  });
});
