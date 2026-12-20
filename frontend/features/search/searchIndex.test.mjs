import test from "node:test";
import assert from "node:assert/strict";
import { SEARCH_PAGES, MAX_QUERY, highlightParts, normalize, pathFor, quickLinks, searchPages } from "./searchIndex.mjs";

const starter = {
  tier: "starter",
  features: { monthlyReview: false, coachLetter: false, mentorShare: false, monthlyReportCard: true, tiltGuard: false, lossDebrief: false, premarketPlan: false, pnlWithoutMistakes: false, setupRuleStats: false, disciplineProgramme: false },
  levels: {},
  requiredTiers: {
    monthlyReview: { true: "elite" }, coachLetter: { true: "elite" }, mentorShare: { true: "elite" },
    tiltGuard: { true: "pro" }, lossDebrief: { true: "pro" }, premarketPlan: { true: "pro" },
    pnlWithoutMistakes: { true: "pro" }, setupRuleStats: { true: "pro" }, disciplineProgramme: { true: "elite" },
  },
};
const ids = (results) => results.map((r) => r.id);

test("normalize: case, accents, symbols, spaces, length", () => {
  assert.equal(normalize("  Tradíng   DNA!! "), "trading dna");
  assert.equal(normalize("P&L"), "p l");
  assert.equal(normalize("(.*+?[]\\"), "");
  assert.equal(normalize("🚀🚀"), "");
  assert.equal(normalize(null), "");
  assert.ok(normalize("a ".repeat(200)).length <= MAX_QUERY);
});

test("empty, spaces-only, emoji-only and symbol-only queries find nothing", () => {
  for (const q of ["", "   ", "🚀", "(.*)", "\\"]) assert.deepEqual(searchPages(q), [], q);
});

test("exact product names come first", () => {
  assert.equal(searchPages("trading dna")[0].id, "trading-dna");
  assert.equal(searchPages("Leak Scan")[0].id, "leak-scan");
  assert.equal(searchPages("weekly report")[0].id, "weekly-report");
  assert.equal(searchPages("JOURNAL")[0].id, "journal");
});

test("prefixes and trader words work", () => {
  assert.equal(searchPages("dna")[0].id, "trading-dna");
  assert.ok(ids(searchPages("revenge")).includes("tilt-guard"));
  assert.ok(ids(searchPages("fomo")).includes("psychology-cost"));
  assert.equal(searchPages("csv")[0].id, "export");
  assert.equal(searchPages("dark mode")[0].id, "settings");
  assert.equal(searchPages("cancel")[0].id, "plans");
  assert.ok(ids(searchPages("mentor")).includes("morning-mentor"));
  assert.ok(ids(searchPages("mentor")).includes("mentor-share"));
  assert.ok(ids(searchPages("screenshot")).includes("upload"));
});

test("one typo is forgiven on longer words", () => {
  assert.equal(searchPages("anlytics")[0].id, "analytics");
  assert.equal(searchPages("jurnal")[0].id, "journal");
  assert.deepEqual(searchPages("xyzxyz"), []);
});

test("every word must match", () => {
  assert.deepEqual(searchPages("dna banana"), []);
});

test("market pages open the current market's path", () => {
  const forex = searchPages("journal", { market: "Forex" })[0];
  const indian = searchPages("journal", { market: "Indian_Market" })[0];
  assert.equal(forex.href, "/trades");
  assert.equal(indian.href, "/indian-market/trades");
  assert.equal(searchPages("weekly report", { market: "Indian_Market" })[0].href, "/weekly-reports?market=Indian_Market");
});

test("locked features carry the plan that unlocks them", () => {
  const review = searchPages("monthly review", { entitlements: starter })[0];
  assert.deepEqual([review.locked, review.tierLabel], [true, "Elite"]);
  const tilt = searchPages("tilt guard", { entitlements: starter })[0];
  assert.deepEqual([tilt.locked, tilt.tierLabel], [true, "Pro"]);
  const card = searchPages("report card", { entitlements: starter })[0];
  assert.equal(card.locked, false);
  assert.equal(searchPages("monthly review")[0].locked, false, "no entitlements yet = no lock flash");
});

test("results are capped", () => {
  assert.ok(searchPages("a", { limit: 3 }).length <= 3);
  assert.ok(searchPages("report").length <= 6);
});

test("every entry is well formed", () => {
  const seen = new Set();
  for (const e of SEARCH_PAGES) {
    assert.ok(!seen.has(e.id), `duplicate id ${e.id}`);
    seen.add(e.id);
    assert.ok(e.title && e.description && Array.isArray(e.keywords), e.id);
    for (const m of ["Forex", "Indian_Market"]) assert.match(pathFor(e, m), /^\//, e.id);
    assert.ok(!/premium/i.test(e.title + e.description), "never say Premium");
  }
});

test("quick links resolve", () => {
  assert.equal(quickLinks({ market: "Indian_Market" })[0].href, "/indian-market/trades");
  assert.equal(quickLinks().length, 5);
});

test("highlightParts splits safely around the match", () => {
  assert.deepEqual(highlightParts("Trading DNA", "dna"), [{ text: "Trading ", match: false }, { text: "DNA", match: true }]);
  assert.deepEqual(highlightParts("Journal", "<b>"), [{ text: "Journal", match: false }]);
  assert.deepEqual(highlightParts("a.b", "."), [{ text: "a", match: false }, { text: ".", match: true }, { text: "b", match: false }]);
  assert.deepEqual(highlightParts("Journal", ""), [{ text: "Journal", match: false }]);
});
