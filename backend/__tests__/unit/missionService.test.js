"use strict";

/**
 * Unit tests for missionService helper functions.
 * Pure logic only — no DB calls.
 */

const { progressPercent, formatAssignment } = require("../../services/missionService");
const { validateTradeForMission, isMissionComplete } = require("../../services/missionProgressService");

// ─── progressPercent ──────────────────────────────────────────────────────────

describe("progressPercent", () => {
  function makeAssignment(overrides) {
    return {
      currentProgress: 0,
      percentNumerator: 0,
      percentDenominator: 0,
      missionSnapshot: { progressMode: "total_trades", target: 20 },
      ...overrides,
    };
  }

  it("returns 0 when currentProgress is 0", () => {
    expect(progressPercent(makeAssignment())).toBe(0);
  });

  it("returns 50 when half done", () => {
    expect(progressPercent(makeAssignment({ currentProgress: 10 }))).toBe(50);
  });

  it("caps at 100", () => {
    expect(progressPercent(makeAssignment({ currentProgress: 25, missionSnapshot: { progressMode: "total_trades", target: 20 } }))).toBe(100);
  });

  it("handles percentage mode", () => {
    const a = makeAssignment({
      missionSnapshot: { progressMode: "percentage", target: 20 },
      percentNumerator: 16,
      percentDenominator: 20,
    });
    expect(progressPercent(a)).toBe(80);
  });

  it("percentage mode returns 0 when denominator is 0", () => {
    const a = makeAssignment({
      missionSnapshot: { progressMode: "percentage", target: 20 },
      percentNumerator: 0,
      percentDenominator: 0,
    });
    expect(progressPercent(a)).toBe(0);
  });
});

// ─── validateTradeForMission ──────────────────────────────────────────────────

describe("validateTradeForMission — risk_per_trade", () => {
  const snapshot = { validationType: "risk_per_trade", progressMode: "consecutive_trades", target: 20, validationConfig: { riskPercentMax: 1.0 } };

  // 100 → 90 stop, closed at 95 for -50: 100 of the account was at risk.
  const trade = { type: "BUY", entryPrice: 100, exitPrice: 95, stopLoss: 90, profit: -50 };
  const grade = (accountSize, t = trade) => validateTradeForMission(t, snapshot, { accountSize }).passed;

  it("passes at and below the limit, fails above it", () => {
    expect(grade(10000)).toBe(true);
    expect(grade(20000)).toBe(true);
    expect(grade(5000)).toBe(false);
  });

  it("is not known without an account size or a stop", () => {
    expect(grade(null)).toBe(null);
    expect(grade(10000, { ...trade, stopLoss: null })).toBe(null);
  });
});

describe("validateTradeForMission — stop_loss_required", () => {
  const snapshot = { validationType: "stop_loss_required", progressMode: "consecutive_trades", target: 30, validationConfig: {} };

  it("passes when stopLoss is set", () => {
    const { passed } = validateTradeForMission({ stopLoss: 1.2345 }, snapshot);
    expect(passed).toBe(true);
  });

  it("fails when stopLoss is 0", () => {
    const { passed } = validateTradeForMission({ stopLoss: 0 }, snapshot);
    expect(passed).toBe(false);
  });

  it("fails when stopLoss is null", () => {
    const { passed } = validateTradeForMission({ stopLoss: null }, snapshot);
    expect(passed).toBe(false);
  });

  it("fails when stopLoss is missing", () => {
    const { passed } = validateTradeForMission({}, snapshot);
    expect(passed).toBe(false);
  });

  it("is not known on a quick log, which never asks for a stop", () => {
    expect(validateTradeForMission({ logMode: "quick" }, snapshot).passed).toBe(null);
  });
});

describe("validateTradeForMission — risk_reward_minimum", () => {
  const snapshot = { validationType: "risk_reward_minimum", progressMode: "total_trades", target: 20, validationConfig: { rrMin: 1.5 } };

  it("passes when RR meets minimum", () => {
    const { passed } = validateTradeForMission({ riskRewardRatio: "1:2" }, snapshot);
    expect(passed).toBe(true);
  });

  it("fails when RR is below minimum", () => {
    const { passed } = validateTradeForMission({ riskRewardRatio: "1:1" }, snapshot);
    expect(passed).toBe(false);
  });

  it("is not known when RR is missing", () => {
    const { passed } = validateTradeForMission({}, snapshot);
    expect(passed).toBe(null);
  });
});

describe("validateTradeForMission — checklist_every_trade", () => {
  const snapshot = { validationType: "checklist_every_trade", progressMode: "consecutive_trades", target: 20, validationConfig: {} };

  it("passes when setupRules array is non-empty", () => {
    const { passed } = validateTradeForMission({ setupRules: ["rule1", "rule2"] }, snapshot);
    expect(passed).toBe(true);
  });

  it("fails when setupRules is empty array", () => {
    const { passed } = validateTradeForMission({ setupRules: [] }, snapshot);
    expect(passed).toBe(false);
  });

  it("fails when setupRules is missing", () => {
    const { passed } = validateTradeForMission({}, snapshot);
    expect(passed).toBe(false);
  });
});

describe("validateTradeForMission — setup score missions", () => {
  const byName = (name, setupScore) =>
    validateTradeForMission({ setupScore, setupRules: [{ label: "a", followed: true }] }, { validationType: "checklist_every_trade", name, validationConfig: {} }).passed;

  it("Rule Adherence needs 90%, A+ Setups 80%, also for missions already running", () => {
    expect(byName("Rule Adherence Streak", 90)).toBe(true);
    expect(byName("Rule Adherence Streak", 89)).toBe(false);
    expect(byName("Rule Adherence Streak", null)).toBe(null);
    expect(byName("A+ Setups Only — This Week", 80)).toBe(true);
    expect(byName("A+ Setups Only — This Week", 79)).toBe(false);
    expect(byName("Checklist Every Trade", 10)).toBe(true);
  });
});

describe("validateTradeForMission — read from the trade, then the reflection", () => {
  const grade = (validationType, trade, reflection, validationConfig = {}) =>
    validateTradeForMission(trade, { validationType, validationConfig }, { reflection }).passed;

  it("plan, confidence and mood", () => {
    expect(grade("plan_adherence", { followedPlan: "yes" })).toBe(true);
    expect(grade("plan_adherence", {}, { followedPlan: "no" })).toBe(false);
    expect(grade("plan_adherence", {})).toBe(null);
    expect(grade("high_confidence_only", { confidence: "Medium" }, null, { confidenceMin: 4 })).toBe(false);
    expect(grade("high_confidence_only", { confidence: "Medium" }, null, { confidenceMin: 3 })).toBe(true);
    expect(grade("calm_mood_percentage", { mood: 4 }, null, { moodMin: 4 })).toBe(true);
    expect(grade("calm_mood_percentage", {})).toBe(null);
  });

  it("psychology complete: empty is a fail until it is filled in", () => {
    expect(grade("psychology_fields_complete", { mood: 3 })).toBe(false);
    expect(grade("psychology_fields_complete", { mood: 3, confidence: "Low" })).toBe(true);
    expect(grade("psychology_fields_complete", {}, { mood: 3, confidence: 4 })).toBe(true);
  });
});

describe("validateTradeForMission — lesson_on_loss", () => {
  const snapshot = { validationType: "lesson_on_loss", progressMode: "total_trades", target: 20, validationConfig: { requireNotes: true } };

  it("returns null for winning trades", () => {
    const { passed } = validateTradeForMission({ profit: 100, notes: "" }, snapshot);
    expect(passed).toBe(null);
  });

  it("passes for losing trade with notes", () => {
    const { passed } = validateTradeForMission({ profit: -50, notes: "I entered too early before the breakout confirmed." }, snapshot);
    expect(passed).toBe(true);
  });

  it("fails for losing trade without notes", () => {
    const { passed } = validateTradeForMission({ profit: -50, notes: "" }, snapshot);
    expect(passed).toBe(false);
  });
});

// ─── isMissionComplete ────────────────────────────────────────────────────────

describe("isMissionComplete", () => {
  it("returns true when currentProgress meets target (consecutive_trades)", () => {
    const a = {
      currentProgress: 20,
      missionSnapshot: { progressMode: "consecutive_trades", target: 20 },
    };
    expect(isMissionComplete(a)).toBe(true);
  });

  it("returns false when currentProgress is below target", () => {
    const a = {
      currentProgress: 15,
      missionSnapshot: { progressMode: "consecutive_trades", target: 20 },
    };
    expect(isMissionComplete(a)).toBe(false);
  });

  it("percentage mode: completes when percentage threshold met after target denominator", () => {
    const a = {
      currentProgress: 30,
      percentNumerator: 24,
      percentDenominator: 30,
      missionSnapshot: { progressMode: "percentage", target: 30, validationConfig: { moodPercentage: 80 } },
    };
    expect(isMissionComplete(a)).toBe(true);
  });

  it("percentage mode: does not complete when denominator not met", () => {
    const a = {
      currentProgress: 15,
      percentNumerator: 15,
      percentDenominator: 15,
      missionSnapshot: { progressMode: "percentage", target: 30, validationConfig: { moodPercentage: 80 } },
    };
    expect(isMissionComplete(a)).toBe(false);
  });

  it("percentage mode: does not complete when percentage too low", () => {
    const a = {
      currentProgress: 30,
      percentNumerator: 20,
      percentDenominator: 30,
      missionSnapshot: { progressMode: "percentage", target: 30, validationConfig: { moodPercentage: 80 } },
    };
    expect(isMissionComplete(a)).toBe(false);
  });
});
