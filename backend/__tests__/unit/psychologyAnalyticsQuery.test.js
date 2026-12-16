"use strict";

// getPsychologyAnalytics must read only the fields it uses, cap the read at
// 10K newest trades, and still see them oldest-first (revenge check).

jest.mock("../../models/Trade", () => ({ find: jest.fn() }));

const Trade = require("../../models/Trade");
const { getPsychologyAnalytics } = require("../../controllers/analyticsController");

function chain(rows) {
  const q = {
    select: jest.fn(() => q),
    sort: jest.fn(() => q),
    limit: jest.fn(() => q),
    lean: jest.fn(() => Promise.resolve(rows)),
  };
  return q;
}

function run() {
  return new Promise((resolve, reject) => {
    const res = { json: resolve, status() { return this; } };
    getPsychologyAnalytics({ query: {}, user: { _id: "u1" } }, res, reject);
  });
}

test("projects, caps and returns trades oldest-first", async () => {
  const day = "2026-12-01T";
  // Newest first, as the query returns them.
  const rows = [
    { profit: -50, mood: 2, confidence: 2, entryPrice: 1.1, stopLoss: 1.0, createdAt: `${day}12:00:00Z` },
    { profit: -10, mood: 3, confidence: 3, entryPrice: 1.1, stopLoss: 1.09, createdAt: `${day}10:00:00Z` },
  ];
  const q = chain(rows);
  Trade.find.mockReturnValue(q);

  const body = await run();

  const fields = q.select.mock.calls[0][0].split(" ");
  expect(fields).toEqual(expect.arrayContaining(["profit", "mood", "confidence", "emotionalTags", "wouldRetake", "entryBasis", "entryPrice", "stopLoss", "createdAt"]));
  expect(fields).not.toContain("extractedText");
  expect(q.sort).toHaveBeenCalledWith({ createdAt: -1 });
  expect(q.limit).toHaveBeenCalledWith(10000);
  // The caller's array is reversed in place to oldest-first.
  expect(rows[0].createdAt).toBe(`${day}10:00:00Z`);
  expect(body.totalTrackedTrades).toBeGreaterThan(0);
});
