// Trading DNA must not be cut off (thinking cap) and must not invent an
// identity when the AI reading is missing.
const { buildFallbackDna, normalizeDna } = require("../../services/tradingDnaPromptService");
const { thinkingBudgetFor } = require("../../utils/geminiConfig");

describe("Trading DNA AI output", () => {
  test("thinking is capped at 1024 by default, like the weekly report", () => {
    if (process.env.GEMINI_THINKING_BUDGET_TRADING_DNA !== undefined) return; // operator override
    expect(thinkingBudgetFor("trading_dna")).toBe(1024);
  });

  test("fallback never names an archetype or a made-up one-liner", () => {
    const bundle = {
      sample: { totalTrades: 87, lowSample: false },
      setups: { best: { name: "Breakout Setup", trades: 87, winRate: 49, expectancy: -5.9 } },
    };
    const dna = normalizeDna(buildFallbackDna(bundle), bundle);
    expect(dna.identity.archetype).toBeNull();
    expect(dna.identity.oneLiner).toBe("");
    expect(dna.identity.tagline).toBe("");
    expect(JSON.stringify(dna)).not.toMatch(/Disciplined Grinder|Stay the course/);
  });

  test("low sample keeps its honest note", () => {
    const bundle = { sample: { totalTrades: 2, lowSample: true } };
    const dna = buildFallbackDna(bundle);
    expect(dna.identity.archetype).toBeNull();
    expect(dna.identity.oneLiner).toMatch(/Not enough trades/);
  });
});
