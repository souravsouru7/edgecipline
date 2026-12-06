"use strict";

const { appConfig } = require("../config");

const TRADE_FEATURES = new Set(["trade_vision", "trade_vision_strong", "trade_text"]);

// Model for one feature: GEMINI_MODEL_<FEATURE> if set, else the existing
// GEMINI_TRADE_MODEL (extraction) or GEMINI_MODEL (everything else). With no
// overrides set this returns exactly what each service used before.
function modelFor(feature) {
  const override = appConfig.ai.featureModels?.[feature];
  if (override) return override;
  // The careful second read defaults to whatever the first read uses.
  if (feature === "trade_vision_strong") return modelFor("trade_vision");
  return TRADE_FEATURES.has(feature) ? appConfig.ai.geminiTradeModel : appConfig.ai.geminiModel;
}

// `thinkingConfig` is a 2.5+ parameter. Older models reject the field with a
// 400, so a rollback of the model name would otherwise take the feature down.
function supportsThinkingConfig(modelName) {
  const match = /gemini-(\d+)(?:\.(\d+))?/.exec(String(modelName || ""));
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2] || 0);
  return major > 2 || (major === 2 && minor >= 5);
}

// Flash-Lite does not think unless asked, and rejects thinkingBudget: 0 with
// a 400 "invalid argument" (live test 2026-11-28, gemini-3.5-flash-lite).
function rejectsZeroThinkingBudget(modelName) {
  return /flash-lite/i.test(String(modelName || ""));
}

// Adds a thinking cap when the model accepts one.
function withThinkingBudget(modelName, generationConfig, budget) {
  if (!supportsThinkingConfig(modelName)) return generationConfig;
  if (budget === 0 && rejectsZeroThinkingBudget(modelName)) return generationConfig;
  return { ...generationConfig, thinkingConfig: { thinkingBudget: budget } };
}

// ── Thinking per feature ────────────────────────────────────────────────────
// Live probe, 2026-12-06 (2-sentence prompt; thinking tokens):
//   3.6 Flash:  default ~950 · budget 0 → 0 · budget 128 → ~660 (a non-zero
//               budget is NOT a cap) · minimal → 0 · low ~600 · medium ~850
//   Flash-Lite: default 0 · budget 0 → 400 error · minimal → 0 · low ~370
//   3.8 Flash:  default ~700 · budget 0 → ~650 (ignored) · minimal → 400
//               error · low ~510
// Gemini 3 models are steered by thinkingLevel; a budget only works as 0.
// So settings are named levels, mapped per model here.
const LEVELS = new Set(["off", "minimal", "low", "medium", "high"]);
// Models that reject thinkingLevel "minimal" (and ignore budget 0).
const NO_MINIMAL = /gemini-(3\.8|[4-9])/i;
// thinkingLevel exists from Gemini 3 on.
const HAS_LEVELS = /gemini-([3-9])/i;

// Normalised setting: "" (model default), a level, or a budget number.
function parseThinking(raw) {
  if (raw === undefined || raw === null) return "";
  const text = String(raw).trim().toLowerCase();
  if (text === "" || text === "default") return "";
  if (LEVELS.has(text)) return text;
  const n = Number(text);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : "";
}

// Applies a thinking setting to a generationConfig for this model.
function withThinking(modelName, generationConfig, setting) {
  const value = parseThinking(setting);
  if (value === "") return generationConfig;
  if (typeof value === "number") return withThinkingBudget(modelName, generationConfig, value);
  if (!supportsThinkingConfig(modelName)) return generationConfig;
  const name = String(modelName || "");
  const lite = rejectsZeroThinkingBudget(name);
  if (value === "off" || value === "minimal") {
    if (lite && value === "off") return generationConfig; // Flash-Lite does not think unless asked
    if (NO_MINIMAL.test(name)) return { ...generationConfig, thinkingConfig: { thinkingLevel: "low" } }; // lowest it takes
    if (value === "off" && !lite) return { ...generationConfig, thinkingConfig: { thinkingBudget: 0 } };
    return HAS_LEVELS.test(name)
      ? { ...generationConfig, thinkingConfig: { thinkingLevel: "minimal" } }
      : { ...generationConfig, thinkingConfig: { thinkingBudget: 0 } };
  }
  if (HAS_LEVELS.test(name)) return { ...generationConfig, thinkingConfig: { thinkingLevel: value } };
  // 2.5 models have no levels: nearest budgets.
  const budget = { low: 512, medium: 2048, high: -1 }[value];
  return { ...generationConfig, thinkingConfig: { thinkingBudget: budget } };
}

// Configured thinking for a feature (GEMINI_THINKING_<FEATURE>), else the
// fallback the service passes (today's behaviour).
function thinkingFor(feature, fallback = "") {
  const raw = appConfig.ai.featureThinking?.[feature];
  const parsed = parseThinking(raw);
  return parsed === "" && (raw === undefined || raw === null || String(raw).trim() === "") ? parseThinking(fallback) : parsed;
}

// Old name, kept for callers that read a numeric cap.
function thinkingBudgetFor(feature) {
  const value = thinkingFor(feature);
  return typeof value === "number" ? value : null;
}

// Applies the feature's configured thinking (or `fallback`).
function applyFeatureThinking(feature, modelName, generationConfig, fallback = "") {
  return withThinking(modelName, generationConfig, thinkingFor(feature, fallback));
}

// Output cap for a feature: GEMINI_MAX_OUTPUT_<FEATURE> if set, else the
// service's default.
function maxOutputFor(feature, fallback) {
  const n = Number(appConfig.ai.featureMaxOutput?.[feature]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

module.exports = {
  applyFeatureThinking,
  maxOutputFor,
  modelFor,
  parseThinking,
  supportsThinkingConfig,
  thinkingBudgetFor,
  thinkingFor,
  withThinking,
  withThinkingBudget,
};
