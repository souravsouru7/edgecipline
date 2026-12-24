"use strict";

// scripts/repairLotSizes: only what is certainly wrong changes, a second run
// finds nothing, and undo gives back exactly what was there.

const fs = require("fs");
const os = require("os");
const path = require("path");
const mongoose = require("mongoose");
const { repair, undo } = require("../../scripts/repairLotSizes");

const A = new mongoose.Types.ObjectId();
const B = new mongoose.Types.ObjectId();
const col = () => mongoose.connection.db.collection("indiantrades");
const all = () => col().find({ user: { $in: [A, B] } }).sort({ _id: 1 }).toArray();
const option = (extra = {}) => ({
  user: A, pair: "NIFTY 25850 CE", underlying: "NIFTY", type: "BUY", instrumentType: "OPTION", deletedAt: null,
  expiryDate: new Date("2026-12-15"), tradeDate: new Date("2026-12-11"), quantity: 2, lotSize: 25,
  entryPrice: 112, exitPrice: 149, profit: 1850, notes: "n", ...extra,
});
let file;

beforeAll(() => mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI));
beforeEach(async () => {
  await col().deleteMany({ user: { $in: [A, B] } });
  file = path.join(os.tmpdir(), `lot-repair-test-${new mongoose.Types.ObjectId()}.json`);
});
afterEach(() => fs.rmSync(file, { force: true }));
afterAll(async () => { await col().deleteMany({ user: { $in: [A, B] } }); await mongoose.disconnect(); });

test("counts first, then changes only the sure ones, once, and can be undone", async () => {
  await col().insertMany([
    option(),
    option({ type: "SELL", profit: -1850 }),
    option({ underlying: "BANK NIFTY", pair: "BANK NIFTY 52000 CE", lotSize: 15, profit: 1110 }),
    option({ quantity: 65, entryPrice: 103.25, exitPrice: 234.95, profit: 8560.5 }),
    option({ quantity: 130, entryPrice: null, exitPrice: null, profit: 900, ocrJobId: "j" }),
    option({ quantity: 10, entryPrice: null, exitPrice: null, profit: -3175.25, ocrJobId: "j" }),
    option({ quantity: 130, entryPrice: 157, exitPrice: 10, profit: 2145, ocrJobId: "j" }),
    option({ lotSize: 65, profit: 4810 }),
    option({ lotSize: 75, profit: 5550 }),
    option({ pair: "RELIANCE 1400 CE", underlying: "RELIANCE", lotSize: 1, profit: 74 }),
    option({ instrumentType: "EQUITY", pair: "TCS", underlying: "" }),
    option({ deletedAt: new Date() }),
    option({ user: B }),
  ]);
  const before = await all();
  const { db } = mongoose.connection;

  const dry = await repair(db, { userId: A });
  expect(dry).toMatchObject({ trades: 10, written: 0, typedPnl: { before: 1110, after: 2220 } });
  expect(dry.counts).toEqual({
    typed: 3, units: 2, "already right": 1, "other size, kept": 1, "not an index option": 1,
    "unclear: no prices or lots": 1, "unclear: P&L is not from the old size": 1,
  });
  expect(await all()).toEqual(before);

  const done = await repair(db, { userId: A, apply: true, backupFile: file });
  expect(done.written).toBe(5);
  const now = await all();
  expect(now.slice(0, 5).map((t) => [t.quantity, t.lotSize, t.profit])).toEqual([
    [2, 65, 4810], [2, 65, -4810], [2, 30, 2220], [1, 65, 8560.5], [2, 65, 900],
  ]);
  expect(now.slice(5)).toEqual(before.slice(5));
  expect(now[0].notes).toBe("n");

  expect((await repair(db, { userId: A })).changes).toEqual([]);
  expect(await undo(db, JSON.parse(fs.readFileSync(file, "utf8")))).toBe(5);
  expect(await all()).toEqual(before);
});

test("a trade edited after the count is not overwritten by undo", async () => {
  await col().insertOne(option());
  const { db } = mongoose.connection;
  await repair(db, { userId: A, apply: true, backupFile: file });
  await col().updateOne({ user: A }, { $set: { profit: 5000 } });
  expect(await undo(db, JSON.parse(fs.readFileSync(file, "utf8")))).toBe(0);
  expect((await all())[0]).toMatchObject({ lotSize: 65, profit: 5000 });
});
