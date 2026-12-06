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
  it("defaults to a 1,200-token output cap with the 512 thinking cap", () => {
    expect(appConfig.ai.coachMaxOutputTokens).toBe(1200);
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

  it("does nothing when the limit is 0", () => {
    expect(coachChatService.trimHistoryForModel(history, 0)).toBe(history);
  });
});

describe("contextForModel", () => {
  const full = { market: "Forex", generatedAt: "2026-12-06T00:00:00Z", recentTrades: Array(20).fill({ pair: "EURUSD", profit: 1 }) };
  const original = appConfig.ai.coachContextMode;
  afterEach(() => { appConfig.ai.coachContextMode = original; });

  it("sends the compact snapshot by default", () => {
    expect(original).toBe("compact");
    expect(coachChatService.contextForModel(full).recentTrades).toHaveLength(5);
  });

  it("sends the full snapshot when COACH_CONTEXT_MODE=full", () => {
    appConfig.ai.coachContextMode = "full";
    expect(coachChatService.contextForModel(full)).toBe(full);
  });
});

describe("buildModelInput", () => {
  it("leaves the snapshot timestamp out so the prompt prefix stays stable", () => {
    const a = buildModelInput({ context: { market: "Forex", generatedAt: "1" }, nextUserMessage: "q" });
    const b = buildModelInput({ context: { market: "Forex", generatedAt: "2" }, nextUserMessage: "q" });
    expect(a).toEqual(b);
    expect(a.contents[0].parts[0].text).not.toMatch(/generatedAt/);
  });
});
