"use strict";

// AI Monthly Coach Letter (build-plan job 28, Elite).
//
// Built on the Monthly Review snapshot (no AI): a saved review's snapshot is
// reused, otherwise it is built the same way. One Gemini call writes the
// letter; it is checked (no financial advice, numbers only from the facts)
// and saved once per user, market and month. A failed or rejected answer
// shows a plain letter from the same facts and is not saved.

const { GoogleGenerativeAI } = require("@google/generative-ai");
const { appConfig } = require("../config");
const { COACH_LETTER } = require("../config/entitlements");
const { hasFeatureLevel, requiredTierFor } = require("./entitlementService");
const usageCounter = require("./usageCounterService");
const CoachLetter = require("../models/CoachLetter");
const MonthlyReview = require("../models/MonthlyReview");
const { _internals: { loadMonthData } } = require("./monthlyReviewService");
const { buildMonthlySnapshot, MIN_TRADES_FOR_REVIEW } = require("../utils/monthlyReview");
const { containsProhibitedFinancialAdvice } = require("./geminiService");
const { guardedCall } = require("../utils/geminiCircuit");
const { applyFeatureThinking, maxOutputFor, modelFor } = require("../utils/geminiConfig");
const { SECTIONS, buildFacts, buildPrompt, fallbackLetter, firstName, letterStats, monthLabel, numbersMatchFacts, parseLetter } = require("../utils/coachLetter");
const { logger } = require("../utils/logger");

const DAY_MS = 24 * 60 * 60 * 1000;
const LOCK_MS = 2 * 60 * 1000;
const CURRENCY = Object.freeze({ Forex: "$", Indian_Market: "₹" });

const present = (doc, extra = {}) => ({
  status: "ready",
  month: doc.month,
  monthLabel: monthLabel(doc.month),
  marketType: doc.marketType,
  greetingName: doc.greetingName || "",
  letter: Object.fromEntries(SECTIONS.map((k) => [k, doc[k]])),
  createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : null,
  stats: doc.stats || null,
  ...extra,
});

async function monthSnapshot(userId, marketType, month) {
  const review = await MonthlyReview.findOne({ user: userId, marketType, month }).select("snapshot").lean();
  if (review?.snapshot) return review.snapshot;
  const data = await loadMonthData(userId, marketType, month);
  return buildMonthlySnapshot({ month, marketType, ...data });
}

/**
 * Figures for a letter saved before `stats` existed. Trades may have been
 * edited since, so they are used (and kept) only when every number in the
 * letter still matches; otherwise the letter goes out without figures.
 */
async function statsForSavedLetter(doc) {
  try {
    const snapshot = await monthSnapshot(doc.user, doc.marketType, doc.month);
    const currency = CURRENCY[doc.marketType];
    if (!snapshot?.sufficientData) return null;
    const text = SECTIONS.map((k) => doc[k]).join(" ");
    if (!numbersMatchFacts(text, buildFacts(snapshot, currency))) return null;
    const stats = letterStats(snapshot, currency);
    await CoachLetter.updateOne({ _id: doc._id }, { $set: { stats } });
    return stats;
  } catch (error) {
    logger.warn("COACH_LETTER_STATS_FAILED", { error: error?.message });
    return null;
  }
}

async function reserveAttempt(userId, now) {
  const key = `coach_letter:attempt:${now.toISOString().slice(0, 10)}`;
  const res = await usageCounter.tryIncrement(userId, key, COACH_LETTER.maxAttemptsPerDay, new Date(now.getTime() + 2 * DAY_MS));
  return res.ok ? key : null;
}

async function callGemini(prompt, userId) {
  if (!appConfig.ai.geminiApiKey) return null;
  const modelName = modelFor("coach_letter");
  const model = new GoogleGenerativeAI(appConfig.ai.geminiApiKey).getGenerativeModel({ model: modelName });
  const result = await guardedCall({
    feature: "coach_letter",
    userId,
    model: modelName,
    call: () => model.generateContent({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: applyFeatureThinking("coach_letter", modelName, { temperature: 0.6, maxOutputTokens: maxOutputFor("coach_letter", 1200), responseMimeType: "application/json" }, "off"),
    }),
  });
  const cand = result?.response?.candidates?.[0];
  const text = cand?.content?.parts ? cand.content.parts.map((p) => p.text || "").join("") : result?.response?.text?.() || "";
  return { letter: parseLetter(text, COACH_LETTER.maxSectionChars), model: modelName };
}

/**
 * @param {{ user, marketType, month, now? }} args  month: YYYY-MM, finished
 */
async function getLetter({ user, marketType, month, now = new Date() }) {
  const saved = await CoachLetter.findOne({ user: user._id, marketType, month }).lean();
  const allowed = hasFeatureLevel(user, "coachLetter", true);
  // A saved letter stays readable by its owner at any tier; its figures (paid
  // numbers, used by the Elite PDF) do not.
  if (saved) {
    const stats = allowed ? saved.stats || (await statsForSavedLetter(saved)) : null;
    return present({ ...saved, stats }, { fallback: false });
  }
  if (!allowed) {
    return { status: "locked", upgradeTier: requiredTierFor("coachLetter", true), month, monthLabel: monthLabel(month) };
  }

  const snapshot = await monthSnapshot(user._id, marketType, month);
  const closed = snapshot?.sample?.closedTrades ?? snapshot?.performance?.trades ?? 0;
  if (!snapshot?.sufficientData || closed < MIN_TRADES_FOR_REVIEW) {
    return { status: "not_enough", month, monthLabel: monthLabel(month), minTrades: MIN_TRADES_FOR_REVIEW, trades: closed };
  }

  const facts = buildFacts(snapshot, CURRENCY[marketType]);
  const name = firstName(user);
  const base = { month, marketType, greetingName: name, stats: letterStats(snapshot, CURRENCY[marketType]) };
  const fallback = () => present({ ...base, ...fallbackLetter(facts) }, { fallback: true });

  const lockKey = `coach_letter:lock:${marketType}:${month}`;
  const lock = await usageCounter.tryLock(user._id, lockKey, LOCK_MS);
  if (!lock) return fallback();
  try {
    const again = await CoachLetter.findOne({ user: user._id, marketType, month }).lean();
    if (again) return present(again, { fallback: false });

    const attemptKey = await reserveAttempt(user._id, now);
    if (!attemptKey) return fallback();

    let ai = null;
    try {
      ai = await callGemini(buildPrompt({ name, facts, maxChars: COACH_LETTER.maxSectionChars }), user._id);
    } catch (error) {
      logger.warn("COACH_LETTER_AI_FAILED", { error: error?.message });
    }
    if (!ai) {
      // The provider never answered: give the attempt back.
      await usageCounter.decrement(user._id, attemptKey).catch(() => {});
      return fallback();
    }
    const letter = ai.letter;
    const allText = letter ? SECTIONS.map((k) => letter[k]).join(" ") : "";
    if (!letter || containsProhibitedFinancialAdvice(allText) || !numbersMatchFacts(allText, facts)) {
      logger.warn("COACH_LETTER_REJECTED", { userId: String(user._id), reason: !letter ? "unparseable" : "checks" });
      return fallback();
    }

    try {
      const doc = await CoachLetter.create({ ...base, user: user._id, ...letter, model: ai.model });
      return present(doc.toObject(), { fallback: false });
    } catch (error) {
      if (error?.code !== 11000) throw error;
      const winner = await CoachLetter.findOne({ user: user._id, marketType, month }).lean();
      return winner ? present(winner, { fallback: false }) : fallback();
    }
  } finally {
    await usageCounter.unlock(user._id, lockKey, lock).catch(() => {});
  }
}

module.exports = { getLetter };
