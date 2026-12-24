import test from "node:test";
import assert from "node:assert/strict";
import { sampleLetter } from "./letterReport.fixture.mjs";
import { costBreakdown, highlight, letterBlocks, letterCards, packLetter } from "./letterReport.mjs";

const { stats, letter } = sampleLetter;
const coloured = (text, s = stats) => highlight(text, s).filter((p) => p.tone).map((p) => `${p.tone}:${p.text}`);

test("cards show the sample's figures", () => {
  assert.deepEqual(letterCards(stats).map((c) => [c.label, c.value]), [
    ["Net P&L", "$201.47"], ["Win rate", "56.5%"], ["Profit factor", "1.35"], ["Plan adherence", "100%"],
  ]);
  assert.equal(letterCards(stats)[0].change.text, "+$91.17");
  assert.equal(letterCards(stats)[2].note, "$59.92 W / $57.75 L");
  assert.equal(letterCards(stats)[3].note, "23 trades · 11 days");
});

test("a losing month is red with a minus; rupees for India", () => {
  const [pnl, winRate] = letterCards({ currency: "₹", netPnL: -154321.5, netPnLChange: -20, winRatePct: 40, winRateChange: -3 });
  assert.deepEqual([pnl.value, pnl.tone, pnl.change.text], ["-₹1,54,321.50", "red", "-₹20.00"]);
  assert.deepEqual([winRate.tone, winRate.change.text], ["red", "-3 pp"]);
});

test("missing figures are left out, not guessed", () => {
  assert.deepEqual(letterCards(null), []);
  assert.equal(costBreakdown(null), null);
  assert.equal(costBreakdown({ leaks: [] }), null);
  assert.deepEqual(letterCards({ trades: 1, tradingDays: 1, planAdherencePct: null }).map((c) => [c.label, c.note]), [["Activity", "1 trade · 1 day"]]);
  assert.deepEqual(letterBlocks({ greeting: "Dear trader,", letter: { opening: "Hi." } }).map((b) => b.type), ["greeting", "text", "sign"]);
});

test("cost bars: share of the total, rules amber", () => {
  const { total, rows } = costBreakdown(stats);
  assert.equal(total, "-$426.85");
  assert.deepEqual(rows.map((r) => [r.share, r.tone, r.amount]), [[84.1, "red", "-$359.19"], [15.9, "red", "-$67.66"], [18.3, "amber", "-$78.10"]]);
  assert.equal(costBreakdown({ leaks: [{ name: "FOMO", cost: -50, trades: 1 }], emotionCost: -10 }).rows[0].share, 100);
});

test("key figures are coloured and the words never change", () => {
  assert.deepEqual(coloured(letter.wins), [
    "green:23 trades across 11 trading days", "green:$201.47", "green:$91.17", "green:56.5%", "green:1.35", "green:100% plan adherence",
  ]);
  assert.deepEqual(coloured(letter.leaks), ["red:-$426.85", "red:-$359.19", "red:-$67.66", "red:-$78.10"]);
  for (const text of Object.values(letter)) assert.equal(highlight(text, stats).map((p) => p.text).join(""), text);
});

test("a fall is never green", () => {
  assert.deepEqual(coloured("Your win rate slipped to 56.5%.", { ...stats, winRateChange: -4 }), []);
  assert.deepEqual(coloured("It cost you $359 in all."), ["red:$359"]);
});

test("a long letter carries on to page 2 between blocks", () => {
  assert.deepEqual(packLetter([100, 100, 100], 320, 900, 10), [[0, 1, 2]]);
  assert.deepEqual(packLetter([100, 100, 100], 319, 900, 10), [[0, 1], [2]]);
});
