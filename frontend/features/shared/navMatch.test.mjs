import { test } from "node:test";
import assert from "node:assert/strict";
import { INSIGHTS_PAGES, YOU_PAGES, isItemActive, isNavActive } from "./navMatch.mjs";

const insights = { href: "/intelligence", match: INSIGHTS_PAGES };
const you = { href: "/you", match: YOU_PAGES };
const journal = { href: "/trades" };

test("hrefs with query or hash still match their page", () => {
  assert.ok(isNavActive("/weekly-reports", "/weekly-reports?market=Forex"));
  assert.ok(isNavActive("/intelligence", "/intelligence#reports"));
  assert.ok(isNavActive("/trades/view", "/trades"));
  assert.ok(!isNavActive("/trades-archive", "/trades"));
});

test("every report page lights up Insights", () => {
  for (const p of ["/weekly-reports", "/report-card", "/coach-letter", "/execution-report", "/monthly-review",
    "/trading-dna", "/leak-scan", "/mentor-share", "/analytics/psychology", "/indian-market/analytics", "/indian-market/intelligence/patterns"]) {
    assert.ok(isItemActive(p, insights), p);
  }
  assert.ok(!isItemActive("/trades", insights));
});

test("Mind Score, Streaks, Reflections and Missions light up You; public mentor view does not", () => {
  for (const p of ["/you", "/progress", "/streaks", "/reflection", "/missions"]) assert.ok(isItemActive(p, you), p);
  assert.ok(!isItemActive("/mentor", you));
  assert.ok(!isItemActive("/mentor", insights));
  assert.ok(isItemActive("/trades/edit", journal));
});
