const { GoogleGenerativeAI } = require("@google/generative-ai");
const { appConfig } = require("../config");
const { logger } = require("../utils/logger");
const { guardedCall } = require("../utils/geminiCircuit");
const { isOverDailyBudget } = require("../utils/aiUsage");
const { applyFeatureThinking, maxOutputFor, modelFor } = require("../utils/geminiConfig");
const {
  MAX_PATTERN_CHARS,
  buildFallbackPatternInsight,
  normalizeReflectionLevel,
  truncate,
} = require("../utils/reflectionTiers");

const MAX_INSIGHT_CHARS = 200;

function getClient() {
  const apiKey = appConfig.ai.geminiApiKey;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set");
  return new GoogleGenerativeAI(apiKey);
}

function truncateInsight(text) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= MAX_INSIGHT_CHARS) return clean;
  // Cut on a word boundary so we don't dangle mid-word.
  const cut = clean.slice(0, MAX_INSIGHT_CHARS);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

// ─── Deterministic fallback ──────────────────────────────────────────────────
// Runs when (a) GEMINI_API_KEY is missing, (b) the API call fails, or (c) the
// response is empty/unusable. The chosen line should still feel personal —
// pull from the actual reflection fields when present.
function buildFallbackInsight({ reflection, context }) {
  const plan = reflection?.followedPlan;
  const repeat = reflection?.wouldRepeat;
  const mood = Number(reflection?.mood);
  const traded = context?.hadTrades;
  const grossPnL = Number(context?.grossPnL || 0);

  if (!traded) {
    return "No trades today, no damage done — sitting out is its own skill.";
  }
  if (plan === "yes" && grossPnL < 0) {
    return "You followed your plan despite losing today. That is long-term discipline compounding quietly.";
  }
  if (plan === "yes" && grossPnL > 0) {
    return "Plan in, profit out. Same process tomorrow — protect what's working.";
  }
  if (plan === "no" && grossPnL > 0) {
    return "Profitable today, but off-plan. The win is luck if the process isn't repeatable — rebuild tomorrow.";
  }
  if (plan === "partly") {
    return "Half-followed plan is a half-edge. Pin down the one rule you skipped and reload tomorrow.";
  }
  if (repeat === "no") {
    return "You wouldn't repeat today — that honesty is the start of the fix. One concrete change tomorrow.";
  }
  if (Number.isFinite(mood) && mood <= 2) {
    return "Heavy day. Close the laptop, walk it off, and reset before the next session.";
  }
  return "Logged today. Consistent reflection is what turns a journal into an edge.";
}

// ─── Gemini path ─────────────────────────────────────────────────────────────
function buildPrompt({ reflection, context, day }) {
  const summary = {
    day,
    tradeCount: context?.tradeCount ?? 0,
    grossPnL: context?.grossPnL ?? 0,
    followedChecklist: Boolean(context?.followedChecklist),
    followedPlan: reflection?.followedPlan ?? null,
    mood: reflection?.mood ?? null,
    confidence: reflection?.confidence ?? null,
    wouldRepeat: reflection?.wouldRepeat ?? null,
    improvement: reflection?.improvement ?? "",
  };

  return `You are an end-of-day trading coach. The trader just submitted a
30-second reflection. Generate ONE coaching line that:
- Is at most ${MAX_INSIGHT_CHARS} characters.
- Reads as a single sentence (no lists, no markdown, no emojis at the start).
- References ONLY the data below — do not invent trades, P&L, or feelings.
- Highlights a specific behavioural pattern (e.g. "followed plan despite a
  losing day") and ends with one calm action for tomorrow.
- Avoids generic motivation. Be specific, warm, and direct.
- Does NOT give buy/sell signals or price predictions.

Reflection JSON:
${JSON.stringify(summary)}

Return plain text only — no JSON, no quotes around the sentence.`;
}

// Elite (advanced): the same single call also reads the last 7 reflections
// and returns one cross-day pattern line alongside today's line.
function compactHistory(history = []) {
  return history
    .filter((r) => r && !r.skipped)
    .slice(0, 7)
    .map((r) => ({
      day: r.day,
      followedPlan: r.followedPlan ?? null,
      mood: r.mood ?? null,
      confidence: r.confidence ?? null,
      wouldRepeat: r.wouldRepeat ?? null,
      improvement: String(r.improvement || "").slice(0, 140),
    }));
}

function buildAdvancedPrompt({ reflection, context, day, history }) {
  return `${buildPrompt({ reflection, context, day }).replace(
    "Return plain text only — no JSON, no quotes around the sentence.",
    ""
  )}
Recent reflections JSON (newest first, may include today):
${JSON.stringify(compactHistory(history))}

Also write ONE pattern line (at most ${MAX_PATTERN_CHARS} characters) about a
recurring behaviour across these recent reflections — e.g. plan adherence
drifting, mood falling on off-plan days, the same improvement note repeating.
Use only the data above. If fewer than 2 recent reflections exist, return "".

Return ONLY valid JSON: {"insight": string, "patternInsight": string}`;
}

function parseAdvanced(text) {
  const cleaned = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === "object") {
      return {
        insight: typeof parsed.insight === "string" ? parsed.insight : "",
        patternInsight: typeof parsed.patternInsight === "string" ? parsed.patternInsight : "",
      };
    }
  } catch {
    // fall through: treat the text as the one-line insight
  }
  return { insight: cleaned.replace(/^["'`]+|["'`]+$/g, ""), patternInsight: "" };
}

function fallbackResult({ reflection, context, history, advanced, model, errored = false }) {
  return {
    insight: truncateInsight(buildFallbackInsight({ reflection, context })),
    patternInsight: advanced ? truncate(buildFallbackPatternInsight(history), MAX_PATTERN_CHARS) : "",
    model,
    fallback: true,
    ...(errored ? { errored: true } : {}),
  };
}

// `level` (Phase 3): basic and full use the original prompt and parameters
// unchanged; advanced adds the recent-reflection history to the SAME call.
// `premium` is kept for older callers; any paid level counts as premium.
async function generateInsight({ reflection, context, day, userId = null, premium = false, level = null, history = [] }) {
  const lvl = level ? normalizeReflectionLevel(level) : (premium ? "full" : "basic");
  const paid = premium || lvl !== "basic";
  const advanced = lvl === "advanced";
  // Over the daily token budget, free-tier insights use the static fallback
  // so paid features keep the remaining headroom.
  if (!appConfig.ai.geminiApiKey || (!paid && await isOverDailyBudget())) {
    return fallbackResult({ reflection, context, history, advanced, model: "fallback-static" });
  }

  try {
    const genAI = getClient();
    const modelName = modelFor("reflection");
    const model = genAI.getGenerativeModel({ model: modelName });
    const prompt = advanced
      ? buildAdvancedPrompt({ reflection, context, day, history })
      : buildPrompt({ reflection, context, day });
    const result = await guardedCall({
      feature: "reflection",
      userId,
      model: modelName,
      call: () => model.generateContent({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        // Short output: no thinking. Uncapped, thinking spent most of
        // the 200-token budget and cut the line off mid-sentence.
        generationConfig: applyFeatureThinking("reflection", modelName, advanced
          ? { temperature: 0.35, maxOutputTokens: maxOutputFor("reflection", 400), responseMimeType: "application/json" }
          : { temperature: 0.35, maxOutputTokens: Math.round(maxOutputFor("reflection", 400) / 2) }, "off"),
      }),
    });

    let text = "";
    const cand = result?.response?.candidates?.[0];
    if (cand?.content?.parts) {
      text = cand.content.parts.map((p) => p.text || "").join("");
    } else {
      text = result?.response?.text?.() || "";
    }

    const parsed = advanced
      ? parseAdvanced(text)
      : { insight: text.replace(/^["'`]+|["'`]+$/g, "").trim(), patternInsight: "" };
    const cleaned = String(parsed.insight || "").trim();

    if (!cleaned) {
      return fallbackResult({ reflection, context, history, advanced, model: "fallback-empty-response" });
    }

    return {
      insight: truncateInsight(cleaned),
      patternInsight: advanced ? truncate(parsed.patternInsight, MAX_PATTERN_CHARS) : "",
      model: modelName,
      fallback: false,
    };
  } catch (error) {
    logger.warn("REFLECTION_INSIGHT_FAILED", {
      day,
      error: error?.message,
    });
    // The provider never answered: callers refund the attempt.
    return fallbackResult({ reflection, context, history, advanced, model: "fallback-error", errored: true });
  }
}

module.exports = {
  MAX_INSIGHT_CHARS,
  buildFallbackInsight,
  generateInsight,
};
