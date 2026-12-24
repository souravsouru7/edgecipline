import test from "node:test";
import assert from "node:assert/strict";
import { buildPatternInterpretation } from "./patternInterpretation.mjs";

const risk = { description: "Low confidence", netPnl: -822.61, winRate: 17.4, count: 23, confidence: "Medium", module: "confidence" };

test("nothing to say without enough data", () => {
  assert.equal(buildPatternInterpretation(null), null);
  assert.equal(buildPatternInterpretation({ insufficient: true }), null);
});

test("the top risk pattern comes first, with its own numbers", () => {
  const items = buildPatternInterpretation({ summary: { topNegativePattern: risk } });
  assert.equal(items.length, 5);
  assert.equal(items[0].text, "Low confidence — 23 trades at 17.4% win rate, net -$822.61.");
  assert.match(items[1].text, /^Confidence is logged before the outcome/);
  assert.match(items[2].text, /^High\. .*medium-confidence sample\.$/);
});

test("currency follows the market", () => {
  const items = buildPatternInterpretation({ summary: { topNegativePattern: risk } }, "₹");
  assert.match(items[0].text, /-₹822\.61/);
});
