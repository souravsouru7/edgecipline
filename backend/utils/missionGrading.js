"use strict";

// Did one trade keep a mission's habit? Pure, no database. Mission progress and
// the mission picks both ask here, so a pick never promises something its
// mission would count differently.

const habits = require("./tradeHabits");
const { setupScoreMinFor } = require("./missionTiers");

/**
 * Returns { passed, reason } for one trade against a mission's snapshot.
 * passed is true / false, or null when the trade says nothing about this habit
 * ("not known"): a null neither adds to a streak nor breaks it.
 *
 * ctx: { reflection, accountSize } for the trade's day and market (optional).
 */
function validateTradeForMission(trade, snapshot, { reflection = null, accountSize = null } = {}) {
  const { validationType } = snapshot;
  const validationConfig = snapshot.validationConfig || {};

  switch (validationType) {
    case "risk_per_trade": {
      const rp = habits.riskPercentOf(trade, accountSize);
      const max = validationConfig.riskPercentMax ?? 1.0;
      if (rp === null) {
        return { passed: null, reason: accountSize ? "Stop or exit missing, risk not known" : "Account size not set, risk not known" };
      }
      // A hair of slack: P&L and prices are rounded, so 1.00% can read 1.02%.
      return rp <= max + 0.05
        ? { passed: true, reason: `Risk ${rp.toFixed(2)}% ≤ ${max}%` }
        : { passed: false, reason: `Risk ${rp.toFixed(2)}% exceeds ${max}%` };
    }

    case "stop_loss_required": {
      const set = habits.stopLossSet(trade);
      if (set === null) return { passed: null, reason: "Quick log, stop loss not known" };
      return set
        ? { passed: true, reason: "Stop loss placed" }
        : { passed: false, reason: "No stop loss" };
    }

    case "risk_reward_minimum": {
      const rr = habits.riskRewardOf(trade);
      const min = validationConfig.rrMin ?? 1.5;
      if (rr === null) return { passed: null, reason: "R:R not recorded" };
      return rr >= min
        ? { passed: true, reason: `R:R ${rr.toFixed(2)} ≥ ${min}` }
        : { passed: false, reason: `R:R ${rr.toFixed(2)} < ${min}` };
    }

    case "checklist_every_trade": {
      const min = setupScoreMinFor(snapshot);
      if (min !== null) {
        const score = habits.setupScoreOf(trade);
        if (score === null) return { passed: null, reason: "No setup score on this trade" };
        return score >= min
          ? { passed: true, reason: `Setup score ${Math.round(score)}% ≥ ${min}%` }
          : { passed: false, reason: `Setup score ${Math.round(score)}% < ${min}%` };
      }
      const used = habits.checklistUsed(trade);
      if (used === null) return { passed: null, reason: "Quick log, checklist not known" };
      return used
        ? { passed: true, reason: "Checklist completed" }
        : { passed: false, reason: "No checklist used" };
    }

    case "lesson_on_loss": {
      const written = habits.lessonWritten(trade);
      if (written === null) return { passed: null, reason: "Not a losing trade" };
      return written
        ? { passed: true, reason: "Lesson note added" }
        : { passed: false, reason: "No lesson note on losing trade" };
    }

    // Empty fields are exactly what this one checks, so empty is a fail. Filling
    // them in later (on the trade or in the day's reflection) turns it around.
    case "psychology_fields_complete": {
      const complete = habits.moodOf(trade, reflection) !== null && habits.confidenceOf(trade, reflection) !== null;
      return complete
        ? { passed: true, reason: "Mood and confidence filled in" }
        : { passed: false, reason: "Mood or confidence is empty" };
    }

    case "plan_adherence": {
      const followed = habits.planFollowed(trade, reflection);
      if (followed === null) return { passed: null, reason: "Plan not recorded" };
      return followed
        ? { passed: true, reason: "Plan followed" }
        : { passed: false, reason: "Plan not followed" };
    }

    case "high_confidence_only": {
      const confidence = habits.confidenceOf(trade, reflection);
      const min = validationConfig.confidenceMin ?? 4;
      if (confidence === null) return { passed: null, reason: "Confidence not recorded" };
      return confidence >= min
        ? { passed: true, reason: `Confidence ${confidence}/5` }
        : { passed: false, reason: `Confidence ${confidence}/5, below ${min}` };
    }

    case "calm_mood_percentage": {
      const mood = habits.moodOf(trade, reflection);
      if (mood === null) return { passed: null, reason: "Mood not recorded" };
      return { passed: mood >= (validationConfig.moodMin ?? 4), reason: `Mood ${mood}/5` };
    }

    default:
      return { passed: null, reason: "Not a trade-level mission" };
  }
}

module.exports = { validateTradeForMission };
