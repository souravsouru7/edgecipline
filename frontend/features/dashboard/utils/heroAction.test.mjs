import { test } from "node:test";
import assert from "node:assert/strict";
import { heroAction, lastWeekStart, marketPhase, weeklyReportDue } from "./heroAction.mjs";

const routes = { reports: "/weekly-reports?market=Forex", reportsHub: "/intelligence#reports", checklist: "/checklist" };
// Wed 2 Dec 2026 at a device hour (Forex uses the device clock).
const at = (hour, min = 0, day = 2) => new Date(2026, 11, day, hour, min, 0);
const base = (over = {}) => ({
  market: "Forex", now: at(10), totalTrades: 12, marketDay: { open: true }, todayKey: "2026-12-02",
  today: {}, checklistToday: false, breakLeft: null, premarketReady: false,
  weekly: { loaded: true, latestWeekStart: "2026-11-23T00:00:00.000Z" }, routes, ...over,
});

test("Forex phases follow the trader's day", () => {
  assert.equal(marketPhase("Forex", at(8, 30)), "pre");
  assert.equal(marketPhase("Forex", at(12)), "session");
  assert.equal(marketPhase("Forex", at(18)), "after");
});

test("NSE phases follow IST whatever the device timezone", () => {
  assert.equal(marketPhase("Indian_Market", new Date("2026-12-02T03:00:00Z")), "pre"); // 08:30 IST
  assert.equal(marketPhase("Indian_Market", new Date("2026-12-02T05:00:00Z")), "session"); // 10:30 IST
  assert.equal(marketPhase("Indian_Market", new Date("2026-12-02T10:30:00Z")), "after"); // 16:00 IST
});

test("first trade comes first; a tilt break beats everything else", () => {
  assert.equal(heroAction(base({ totalTrades: 0 })).key, "first");
  const brk = heroAction(base({ breakLeft: "9:12" }));
  assert.equal(brk.key, "break");
  assert.equal(brk.action.kind, "none");
  assert.match(brk.body, /9:12 left/);
});

test("pre-market: plan if ready, else checklist", () => {
  assert.equal(heroAction(base({ now: at(8), premarketReady: true })).key, "premarket");
  assert.equal(heroAction(base({ now: at(8) })).key, "plan");
});

test("in session: tilt check", () => {
  const h = heroAction(base({ now: at(11) }));
  assert.equal(h.key, "tilt");
  assert.equal(h.action.href, "/checklist");
});

test("after the session: log, reflect, or a calm closed day", () => {
  assert.equal(heroAction(base({ now: at(19) })).key, "log-today");
  assert.equal(heroAction(base({ now: at(19), today: { hadTrades: true } })).key, "reflect");
  assert.equal(heroAction(base({ now: at(19), today: { completed: true } })).key, "closed-day");
});

test("weekly report: due on the weekend / Monday morning when last week's isn't built", () => {
  const sat = { now: at(11, 0, 5), todayKey: "2026-12-05", marketDay: { open: false } };
  const stale = { loaded: true, latestWeekStart: "2026-11-16T00:00:00.000Z" };
  assert.equal(heroAction(base({ ...sat, weekly: stale })).key, "weekly");
  assert.equal(heroAction(base({ ...sat })).key, "closed", "already built for last week");
  const mon = { now: at(8, 0, 7), todayKey: "2026-12-07" };
  assert.equal(heroAction(base({ ...mon, weekly: { loaded: true, latestWeekStart: "2026-11-23T00:00:00.000Z" } })).key, "weekly");
});

test("weekly due: needs the list loaded and some trades", () => {
  const now = at(10);
  assert.equal(lastWeekStart(now).toISOString().slice(0, 10), "2026-11-23");
  assert.equal(weeklyReportDue({ loaded: false, totalTrades: 5, now }), false);
  assert.equal(weeklyReportDue({ loaded: true, totalTrades: 0, now }), false);
  assert.equal(weeklyReportDue({ loaded: true, totalTrades: 5, latestWeekStart: null, now }), true);
});

test("copy never pushes a trade during the session or celebrates P&L", () => {
  for (const now of [at(8), at(11), at(19)]) {
    const h = heroAction(base({ now }));
    assert.doesNotMatch(`${h.title} ${h.body}`, /profit|win|P&L|!/i);
  }
});
