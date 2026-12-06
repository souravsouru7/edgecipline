// Trading DNA must not be cut off (thinking cap) and must not invent an
// identity when the AI reading is missing.
const { buildFallbackDna, normalizeDna } = require("../../services/tradingDnaPromptService");
const { thinkingFor } = require("../../utils/geminiConfig");

describe("Trading DNA AI output", () => {
  // A 1024 budget was not a cap on Gemini 3 (it thought fully, and the JSON
  // was cut off at 4,092 of 4,096). "low" is a real cap (2026-12-06).
  test("thinking is capped at \"low\" by default, like the weekly report", () => {
    if (process.env.GEMINI_THINKING_TRADING_DNA !== undefined || process.env.GEMINI_THINKING_BUDGET_TRADING_DNA !== undefined) return; // operator override
    expect(thinkingFor("trading_dna")).toBe("low");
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
