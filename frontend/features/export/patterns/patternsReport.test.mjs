import test from "node:test";
import assert from "node:assert/strict";
import { samplePatterns } from "./patternsReport.fixture.mjs";
import { MAX_EMOTION_BARS, buildPatternsReport, money, niceTicks, packPages, splitSection, twoLines, winRateTone } from "./patternsReport.mjs";
import { buildPatternInterpretation } from "../../analytics/utils/patternInterpretation.mjs";

const build = (patterns, options = {}) => buildPatternsReport(patterns, { interpretation: buildPatternInterpretation(patterns) || [], ...options });
const byId = (sections, id) => sections.find((s) => s.id === id);
const block = (section, type) => section.blocks.find((b) => b.type === type);

test("money: sign, symbol, separators", () => {
  assert.equal(money(2306.16), "+$2,306.16");
  assert.equal(money(-822.61), "-$822.61");
  assert.equal(money(0), "+$0.00");
  assert.equal(money(1082.78, "forex", 0), "+$1,083");
  assert.equal(money(-154321.5, "indian"), "-₹1,54,321.50");
});

test("one win-rate colour rule, so a good rate is never red", () => {
  assert.deepEqual([66.7, 45, 44.9, 30, 29.9, 0].map(winRateTone), ["green", "green", "amber", "amber", "red", "red"]);
  const cards = block(byId(build(samplePatterns), "streaks"), "streaks").items;
  assert.equal(cards.find((c) => c.name === "After 4+ losses").tone, "green");
});

test("the sample has every section, in the sample's order", () => {
  assert.deepEqual(build(samplePatterns).map((s) => s.id), [
    "summary", "streaks", "combinations", "emotions", "confidence", "mood", "timing", "setupScore", "rules", "rankings", "interpretation", "closing",
  ]);
});

test("summary cards show the sample's figures", () => {
  const { items } = block(byId(build(samplePatterns), "summary"), "kpis");
  assert.deepEqual(items.map((k) => k.value), ["+$2,306.16", "-$822.61", "+$1,487.54", "+$1,082.78"]);
  assert.equal(items[3].note, "Friday · 64.7% WR");
});

test("no data: nothing is printed or made up", () => {
  assert.deepEqual(buildPatternsReport(null), []);
  assert.deepEqual(buildPatternsReport({ insufficient: true }), []);
  const thin = { insufficient: false, summary: {}, rankings: { top5Positive: [], top5Negative: [] }, mood: { byMood: [] }, emotions: { byTag: [] } };
  assert.deepEqual(buildPatternsReport(thin).map((s) => s.id), ["summary", "closing"]);
});

test("a losing day is not called the best day", () => {
  const patterns = { ...samplePatterns, summary: { ...samplePatterns.summary, bestDay: { day: "Friday", netPnl: -5, winRate: 40, count: 9 } } };
  assert.ok(!block(byId(build(patterns), "summary"), "kpis").items.some((k) => k.label === "Best trading day"));
});

test("older cached results without a base win rate hide the base line", () => {
  const { baseWinRate, ...winStreaks } = samplePatterns.winStreaks;
  assert.equal(baseWinRate, 42.6);
  const streaks = byId(build({ ...samplePatterns, winStreaks }), "streaks");
  assert.equal(streaks.subtitle, "How streaks affect your next trade");
  assert.ok(block(streaks, "bars").charts.every((c) => c.base === null));
});

test("Indian market: rupees in the numbers and in the insight text", () => {
  const text = JSON.stringify(buildPatternsReport(samplePatterns, { market: "indian" }));
  assert.ok(text.includes("₹"));
  assert.ok(!text.includes("$"));
});

test("the emotion chart is capped and says so; the table keeps every tag", () => {
  const byTag = Array.from({ length: 15 }, (_, i) => ({ tag: `Tag ${i}`, type: "neutral", count: 5, winRate: 40, netPnl: i * 10 - 70, confidence: "Low" }));
  const emotions = byId(build({ ...samplePatterns, emotions: { byTag, insight: null } }), "emotions");
  assert.equal(block(emotions, "hbars").bars.length, MAX_EMOTION_BARS);
  assert.equal(block(emotions, "hbars").note, "12 largest of 15");
  assert.equal(block(emotions, "table").rows.length, 15);
});

test("packPages keeps sections whole and in order", () => {
  assert.deepEqual(packPages([400, 700, 600, 400, 300], 1000, 12), [[0], [1], [2], [3, 4]]);
  assert.deepEqual(packPages([494, 494], 1000, 12), [[0, 1]]);
  assert.deepEqual(packPages([495, 494], 1000, 12), [[0], [1]]);
});

test("splitSection moves the last rows and the insight to a second part", () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ name: `Rule ${i}` }));
  const section = { id: "rules", title: "Rules", blocks: [{ type: "table", columns: [], rows }, { type: "insight", text: "x" }] };
  const [first, second] = splitSection(section, 90, Array(10).fill(35));
  assert.equal(first.blocks[0].rows.length, 7);
  assert.equal(first.blocks.length, 1);
  assert.deepEqual(second.blocks[0].rows.map((r) => r.name), ["Rule 7", "Rule 8", "Rule 9"]);
  assert.equal(second.blocks[1].type, "insight");
  assert.deepEqual([second.id, second.continued], ["rules~2", true]);
  assert.equal(splitSection(second, 40, Array(3).fill(35))[1].id, "rules~3");
  assert.equal(splitSection({ id: "a", blocks: [{ type: "label" }] }, 50, []).length, 1);
});

test("chart ticks are round and cover the data", () => {
  assert.deepEqual(niceTicks(-401.67, 595.13, 5), [-600, -400, -200, 0, 200, 400, 600]);
  assert.deepEqual(niceTicks(0, 74.7, 4), [0, 20, 40, 60, 80]);
  assert.ok(niceTicks(0, 0).length > 1);
});

test("bar names fit on two lines", () => {
  assert.deepEqual(twoLines("After 4+ losses"), ["After", "4+ losses"]);
  assert.deepEqual(twoLines("London-NY Overlap"), ["London-NY", "Overlap"]);
  assert.deepEqual(twoLines("Overconfidence"), ["Overconfide…"]);
  assert.deepEqual(twoLines("New York"), ["New", "York"]);
});
