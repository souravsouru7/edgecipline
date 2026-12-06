"use strict";

// Thinking settings per model (live probe 2026-12-06): Gemini 3 takes
// thinkingLevel; a budget only limits thinking when it is 0; Flash-Lite
// rejects budget 0; 3.8 Flash rejects "minimal" and ignores budget 0.

const { appConfig } = require("../../config");
const { applyFeatureThinking, maxOutputFor, parseThinking, thinkingFor, withThinking } = require("../../utils/geminiConfig");

const base = { temperature: 0.2 };

describe("withThinking", () => {
  it("turns thinking off on 3.6 Flash with a 0 budget", () => {
    expect(withThinking("gemini-3.6-flash", base, "off")).toEqual({ ...base, thinkingConfig: { thinkingBudget: 0 } });
  });

  it("sends nothing to Flash-Lite for off (it does not think unless asked)", () => {
    expect(withThinking("gemini-3.5-flash-lite", base, "off")).toEqual(base);
    expect(withThinking("gemini-3.5-flash-lite", base, "minimal")).toEqual({ ...base, thinkingConfig: { thinkingLevel: "minimal" } });
  });

  it("uses the lowest level 3.8 Flash accepts", () => {
    expect(withThinking("gemini-3.8-flash", base, "off")).toEqual({ ...base, thinkingConfig: { thinkingLevel: "low" } });
    expect(withThinking("gemini-3.8-flash", base, "minimal")).toEqual({ ...base, thinkingConfig: { thinkingLevel: "low" } });
  });

  it("sends a level as thinkingLevel on Gemini 3", () => {
    expect(withThinking("gemini-3.6-flash", base, "low")).toEqual({ ...base, thinkingConfig: { thinkingLevel: "low" } });
    expect(withThinking("gemini-3.5-flash", base, "minimal")).toEqual({ ...base, thinkingConfig: { thinkingLevel: "minimal" } });
  });

  it("keeps a number as a budget, and default as no setting", () => {
    expect(withThinking("gemini-3.6-flash", base, 512)).toEqual({ ...base, thinkingConfig: { thinkingBudget: 512 } });
    expect(withThinking("gemini-3.6-flash", base, "")).toEqual(base);
    expect(withThinking("gemini-3.6-flash", base, "default")).toEqual(base);
  });

  it("maps levels to budgets on 2.5 models and skips older ones", () => {
    expect(withThinking("gemini-2.5-flash", base, "low")).toEqual({ ...base, thinkingConfig: { thinkingBudget: 512 } });
    expect(withThinking("gemini-1.5-flash", base, "low")).toEqual(base);
  });
});

describe("thinkingFor / applyFeatureThinking", () => {
  const saved = { ...appConfig.ai.featureThinking };
  afterEach(() => { appConfig.ai.featureThinking = { ...saved }; });

  it("defaults keep today's requests", () => {
    expect(thinkingFor("coach")).toBe(512);
    expect(thinkingFor("reflection")).toBe("off");
    expect(thinkingFor("weekly_report")).toBe("low");
    expect(thinkingFor("trading_dna")).toBe("low");
    expect(thinkingFor("monthly_review")).toBe("low");
  });

  it("an env value wins over the service fallback", () => {
    appConfig.ai.featureThinking.loss_debrief = "low";
    expect(applyFeatureThinking("loss_debrief", "gemini-3.6-flash", base, "off")).toEqual({ ...base, thinkingConfig: { thinkingLevel: "low" } });
  });

  it("an unset feature uses the fallback", () => {
    appConfig.ai.featureThinking.monthly_review = "";
    expect(thinkingFor("monthly_review", 1024)).toBe(1024);
  });

  it("parses settings", () => {
    expect(parseThinking(" LOW ")).toBe("low");
    expect(parseThinking("256")).toBe(256);
    expect(parseThinking("nonsense")).toBe("");
  });
});

describe("maxOutputFor", () => {
  const saved = { ...appConfig.ai.featureMaxOutput };
  afterEach(() => { appConfig.ai.featureMaxOutput = { ...saved }; });

  it("uses the service default when no env cap is set", () => {
    expect(maxOutputFor("trading_dna", 4096)).toBe(4096);
  });

  it("uses GEMINI_MAX_OUTPUT_<FEATURE> when set", () => {
    appConfig.ai.featureMaxOutput.loss_debrief = "250";
    expect(maxOutputFor("loss_debrief", 300)).toBe(250);
    appConfig.ai.featureMaxOutput.loss_debrief = "nope";
    expect(maxOutputFor("loss_debrief", 300)).toBe(300);
  });
});
