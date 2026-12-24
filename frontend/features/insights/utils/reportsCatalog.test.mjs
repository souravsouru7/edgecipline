import { test } from "node:test";
import assert from "node:assert/strict";
import { REPORTS, reportCards } from "./reportsCatalog.mjs";

const free = {
  tier: "free",
  features: { monthlyReview: false, monthlyReportCard: false, coachLetter: false, mentorShare: false },
  requiredTiers: {
    monthlyReview: { true: "elite" }, monthlyReportCard: { true: "starter" }, coachLetter: { true: "elite" }, mentorShare: { true: "elite" },
  },
};
const elite = { tier: "elite", features: { monthlyReview: true, monthlyReportCard: true, coachLetter: true, mentorShare: true } };

test("all eight reports, Leak Scan badged Free only on Free", () => {
  assert.deepEqual(REPORTS.map((r) => r.title), [
    "Weekly report", "Monthly review", "Report Card", "Coach Letter", "Execution report", "Trading DNA", "Leak Scan", "Mentor Share",
  ]);
  const badge = (ent) => reportCards(ent).find((c) => c.key === "leakScan").badge;
  assert.equal(badge(free), "Free");
  assert.equal(badge({ ...free, tier: "starter" }), null);
  assert.equal(badge(elite), null);
  assert.equal(badge(null), null); // loading
});

test("Trading DNA goes to the full report, Weekly report keeps the market", () => {
  const cards = reportCards(null, "Indian_Market");
  assert.equal(cards.find((c) => c.key === "dna").href, "/trading-dna");
  assert.equal(cards.find((c) => c.key === "weekly").href, "/weekly-reports?market=Indian_Market");
});

test("padlock only for paid features the plan lacks, with the plan name", () => {
  const cards = Object.fromEntries(reportCards(free).map((c) => [c.key, c]));
  assert.deepEqual([cards.monthly.locked, cards.monthly.tierLabel], [true, "Elite"]);
  assert.deepEqual([cards.reportCard.locked, cards.reportCard.tierLabel], [true, "Starter"]);
  for (const k of ["weekly", "execution", "dna", "leakScan"]) assert.equal(cards[k].locked, false, k);
  assert.ok(reportCards(elite).every((c) => !c.locked));
});

test("nothing looks locked while plans are loading", () => {
  assert.ok(reportCards(null).every((c) => !c.locked));
});
