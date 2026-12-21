import test from "node:test";
import assert from "node:assert/strict";
import { monthOptions, previousMonth, reportCardFilename, reportCardView } from "./reportCardView.mjs";

const CARD = {
  month: "2026-11", monthLabel: "November 2026", inProgress: false, currency: "₹",
  trades: 24, winRate: 46, mindScore: 71, mindScoreChange: 8, disciplinePct: 63,
  emotionsCost: 8400, headline: "Emotions cost you ₹8,400",
  topEmotion: { tag: "Revenge", cost: 5000, trades: 3 }, insufficient: false,
};

test("the strategy card: headline, Mind Score with change, discipline %, trades", () => {
  const v = reportCardView(CARD);
  assert.equal(v.title, "November 2026");
  assert.equal(v.headline, "Emotions cost you ₹8,400");
  assert.equal(v.emotionsCostPositive, false);
  const [mind, discipline, trades] = v.stats;
  assert.deepEqual([mind.value, mind.sub, mind.tone], ["71", "▲ 8 vs last month", "up"]);
  assert.deepEqual([discipline.value, discipline.tone], ["63%", "mid"]);
  assert.equal(reportCardView({ ...CARD, disciplinePct: 82 }).stats[1].tone, "up");
  assert.equal(reportCardView({ ...CARD, disciplinePct: 41 }).stats[1].tone, "down");
  assert.deepEqual([trades.value, trades.sub], ["24", "46% win rate"]);
  assert.equal(v.footnote, "Costliest emotion: Revenge (3 trades)");
  assert.equal(v.insufficientText, null);
});

test("image fields: month label, headline split into lead + amount, emotion", () => {
  const v = reportCardView(CARD);
  assert.equal(v.month, "NOVEMBER 2026");
  assert.deepEqual([v.headlineLead, v.amount], ["Emotions cost you", "₹8,400"]);
  assert.deepEqual(v.emotion, { tag: "Revenge", trades: 3 });
  const usd = reportCardView({ ...CARD, headline: "Emotions cost you $1,24,500.50" });
  assert.deepEqual([usd.headlineLead, usd.amount], ["Emotions cost you", "$1,24,500.50"]);
  const calm = reportCardView({ ...CARD, emotionsCost: 0, headline: "Your emotions didn't cost you money", topEmotion: null });
  assert.deepEqual([calm.headlineLead, calm.amount, calm.emotion], [null, null, null]);
  assert.equal(reportCardView({ ...CARD, inProgress: true }).month, "NOVEMBER 2026 · SO FAR");
  assert.equal(reportCardView({ ...CARD, trades: 0 }).amount, null);
});

test("current month says so far; missing numbers show a dash", () => {
  const v = reportCardView({ ...CARD, inProgress: true, mindScore: null, mindScoreChange: null, disciplinePct: null, winRate: null, topEmotion: null, insufficient: true, emotionsCost: 0 });
  assert.equal(v.title, "November 2026 · so far");
  assert.equal(v.stats[0].value, "—");
  assert.equal(v.stats[0].sub, null);
  assert.equal(v.stats[1].value, "—");
  assert.equal(v.stats[2].sub, null);
  assert.equal(v.footnote, null);
  assert.equal(v.emotionsCostPositive, true);
  assert.match(v.insufficientText, /few more trades/);
  assert.equal(reportCardView(null), null);
});

test("zero trades: no money claim, quiet subline, dashes marked empty", () => {
  const v = reportCardView({ ...CARD, trades: 0, winRate: null, mindScore: null, mindScoreChange: null, disciplinePct: null, emotionsCost: 0, headline: "Your emotions didn't cost you money", topEmotion: null });
  assert.equal(v.headline, "No trades logged");
  assert.match(v.subline, /Log trades/);
  assert.equal(v.emotionsCostPositive, false);
  assert.equal(v.stats[0].empty, true);
  assert.equal(v.stats[2].value, "0");
  assert.equal(v.stats[2].empty, false);
  assert.equal(reportCardView(CARD).subline, null);
});

test("Mind Score down and unchanged", () => {
  assert.equal(reportCardView({ ...CARD, mindScoreChange: -5 }).stats[0].sub, "▼ 5 vs last month");
  assert.equal(reportCardView({ ...CARD, mindScoreChange: 0 }).stats[0].sub, "Same as last month");
});

test("month picker: current month first marked so far, then 11 more", () => {
  const opts = monthOptions(new Date("2026-12-05T00:00:00Z"));
  assert.equal(opts.length, 12);
  assert.deepEqual(opts[0], { value: "2026-12", label: "December 2026 (so far)" });
  assert.deepEqual(opts[1], { value: "2026-11", label: "November 2026" });
  assert.equal(opts[11].value, "2026-01");
  assert.equal(previousMonth(new Date("2027-01-10T00:00:00Z")), "2026-12");
  assert.equal(reportCardFilename(CARD), "edgecipline-report-card-2026-11.png");
});
