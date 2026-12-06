import test from "node:test";
import assert from "node:assert/strict";
import { sessionCardRows } from "./sessionCard.mjs";

const s = (total, profit, wins = 0) => ({ total, profit, wins, winRate: total ? ((wins / total) * 100).toFixed(1) : 0 });

test("no data → nothing", () => {
  assert.deepEqual(sessionCardRows(null), { rows: [], notes: [] });
  assert.deepEqual(sessionCardRows({ bySession: {} }), { rows: [], notes: [] });
});

test("one losing trade in one session → single red row, never 'best'", () => {
  const out = sessionCardRows({
    bySession: { "London-NY Overlap": s(1, -40.94) },
    bestSession: { name: "London-NY Overlap", profit: "-40.94", winRate: "0.0", trades: 1 },
    worstSession: null,
    bestSessionWR: { name: "London-NY Overlap", winRate: "0.0", trades: 1 },
  });
  assert.equal(out.rows.length, 1);
  assert.equal(out.rows[0].label, "London-NY Overlap");
  assert.equal(out.rows[0].tone, "loss");
  assert.equal(out.rows[0].value, -40.94);
  assert.equal(out.rows[0].sub, "1 trade · 0% win rate");
  assert.ok(out.notes.includes("Trade in another session to compare."));
  assert.ok(out.notes.some((n) => n.startsWith("Win rate shows after 3")));
});

test("one losing session given only as 'worst' → same single red row", () => {
  const out = sessionCardRows({
    bySession: { Opening: s(1, -500) },
    bestSession: null,
    worstSession: { name: "Opening", profit: "-500.00", winRate: "0.0", trades: 1 },
  });
  assert.deepEqual(out.rows.map((r) => [r.key, r.label, r.tone]), [["only", "Opening", "loss"]]);
});

test("best session that lost is hidden", () => {
  const out = sessionCardRows({
    bySession: { London: s(2, -10), Asia: s(2, -50) },
    bestSession: { name: "London", profit: "-10.00", winRate: "0.0", trades: 2 },
    worstSession: { name: "Asia", profit: "-50.00", winRate: "0.0", trades: 2 },
  });
  assert.deepEqual(out.rows.map((r) => r.key), ["worst"]);
  assert.equal(out.rows[0].tone, "loss");
});

test("one win and one loss → green best, red worst", () => {
  const out = sessionCardRows({
    bySession: { London: s(3, 120, 2), Asia: s(3, -60, 1) },
    bestSession: { name: "London", profit: "120.00", winRate: "66.7", trades: 3 },
    worstSession: { name: "Asia", profit: "-60.00", winRate: "33.3", trades: 3 },
    bestSessionWR: { name: "London", winRate: "66.7", trades: 3 },
  });
  assert.deepEqual(out.rows.map((r) => [r.key, r.tone]), [["best", "profit"], ["worst", "loss"], ["wr", "neutral"]]);
  assert.equal(out.notes.length, 0);
});

test("win rate needs 3 trades in a session", () => {
  const out = sessionCardRows({
    bySession: { London: s(2, 20, 2), Asia: s(1, -5) },
    bestSession: { name: "London", profit: "20.00", winRate: "100.0", trades: 2 },
    worstSession: { name: "Asia", profit: "-5.00", winRate: "0.0", trades: 1 },
    bestSessionWR: { name: "London", winRate: "100.0", trades: 2 },
  });
  assert.ok(!out.rows.some((r) => r.key === "wr"));
});
