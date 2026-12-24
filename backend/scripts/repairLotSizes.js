/**
 * Correct Indian index option trades saved with the old lot sizes
 * (utils/indianLots). Without --apply it only counts, and writes nothing.
 *
 *   node scripts/repairLotSizes.js --email a@b.com          count one user
 *   node scripts/repairLotSizes.js --email a@b.com --apply  change one user
 *   node scripts/repairLotSizes.js --all [--apply]          everyone
 *   node scripts/repairLotSizes.js --undo <backup.json>     put it all back
 *
 * Reads REPAIR_MONGO_URI (never .env's MONGO_URI, so it can't hit the live
 * database by accident). --apply first saves the old values to a backup file.
 *
 * Two kinds are changed; everything else is left alone and counted:
 *   typed  the saved P&L is exactly prices x lots x the OLD size, so both the
 *          size and the P&L are wrong -> right size, P&L worked out again
 *   units  a screenshot's units were saved as lots -> lots; P&L untouched
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { isOldSize, lotSizeFor, unitsAsLots } = require("../utils/indianLots");
const { deriveIndianProfit } = require("../utils/tradeProfit");

const FIELDS = ["quantity", "lotSize", "profit"];

/** @returns {{ kind: string, set?: object }} what to do with one saved trade */
function planRepair(trade) {
  const size = lotSizeFor(trade.underlying || trade.pair, trade.expiryDate || trade.tradeDate);
  if (!size) return { kind: "not an index option" };

  const lots = unitsAsLots(trade, { fromScreenshot: Boolean(trade.ocrJobId) });
  if (lots) return { kind: "units", set: lots };

  if (trade.lotSize === size) return { kind: "already right" };
  if (!isOldSize(trade, trade.lotSize)) return { kind: trade.lotSize ? "other size, kept" : "no size saved" };

  const saved = deriveIndianProfit(trade);
  if (saved === null || trade.profit == null) return { kind: "unclear: no prices or lots" };
  if (Math.abs(saved - trade.profit) > 0.01) return { kind: "unclear: P&L is not from the old size" };
  return { kind: "typed", set: { lotSize: size, profit: deriveIndianProfit({ ...trade, lotSize: size }) } };
}

const pickOld = (trade) => Object.fromEntries(FIELDS.map((f) => [f, trade[f] === undefined ? null : trade[f]]));

async function repair(db, { userId = null, apply = false, backupFile }) {
  const trades = db.collection("indiantrades");
  const query = { deletedAt: null, instrumentType: { $ne: "EQUITY" }, ...(userId ? { user: userId } : {}) };
  const projection = {
    user: 1, pair: 1, underlying: 1, type: 1, instrumentType: 1, entryPrice: 1, exitPrice: 1, profit: 1,
    quantity: 1, lotSize: 1, sharesQty: 1, expiryDate: 1, tradeDate: 1, ocrJobId: 1,
  };
  const rows = await trades.find(query, { projection }).toArray();

  const counts = {};
  const changes = [];
  for (const trade of rows) {
    const { kind, set } = planRepair(trade);
    counts[kind] = (counts[kind] || 0) + 1;
    if (set) changes.push({ id: String(trade._id), user: String(trade.user), pair: trade.pair, kind, old: pickOld(trade), set });
  }
  const typed = changes.filter((c) => c.kind === "typed");
  const sum = (list, get) => Math.round(list.reduce((a, c) => a + get(c), 0) * 100) / 100;
  const report = {
    trades: rows.length,
    counts,
    users: new Set(changes.map((c) => c.user)).size,
    typedPnl: { before: sum(typed, (c) => c.old.profit), after: sum(typed, (c) => c.set.profit) },
    changes,
    written: 0,
  };
  if (!apply || !changes.length) return report;

  fs.writeFileSync(backupFile, JSON.stringify(changes, null, 1), { flag: "wx" });
  const { ObjectId } = require("mongoose").mongo;
  for (const c of changes) {
    // Only if nobody edited the trade since it was read.
    const res = await trades.updateOne({ _id: new ObjectId(c.id), ...c.old }, { $set: c.set });
    report.written += res.modifiedCount;
  }
  return report;
}

async function undo(db, changes) {
  const { ObjectId } = require("mongoose").mongo;
  let restored = 0;
  for (const c of changes) {
    const res = await db.collection("indiantrades").updateOne({ _id: new ObjectId(c.id), ...c.set }, { $set: c.old });
    restored += res.modifiedCount;
  }
  return restored;
}

async function main() {
  const args = process.argv.slice(2);
  const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
  const email = valueOf("--email");
  const undoFile = valueOf("--undo");
  const uri = process.env.REPAIR_MONGO_URI;
  if (!uri) throw new Error("Set REPAIR_MONGO_URI");
  if (!email && !undoFile && !args.includes("--all")) throw new Error("Say --email <address>, --all or --undo <file>");
  if (process.env.MONGO_DNS_SERVERS) require("dns").setServers(process.env.MONGO_DNS_SERVERS.split(","));

  const mongoose = require("mongoose");
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 20000, family: 4 });
  const { db } = mongoose.connection;
  try {
    if (undoFile) {
      const changes = JSON.parse(fs.readFileSync(undoFile, "utf8"));
      console.log(`${db.databaseName}: put back ${await undo(db, changes)} of ${changes.length}`);
      return;
    }
    let userId = null;
    if (email) {
      const user = await db.collection("users").findOne({ email: email.trim().toLowerCase() }, { projection: { _id: 1 } });
      if (!user) throw new Error("No user with that email");
      userId = user._id;
    }
    const apply = args.includes("--apply");
    const backupFile = path.resolve(valueOf("--backup") || `lot-repair-${Date.now()}.json`);
    const { changes, ...report } = await repair(db, { userId, apply, backupFile });
    console.log(db.databaseName, JSON.stringify(report, null, 1));
    if (userId) changes.forEach((c) => console.log(c.kind, c.pair, JSON.stringify(c.old), "->", JSON.stringify(c.set)));
    console.log(apply && changes.length ? `Backup: ${backupFile}` : "Nothing was written.");
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => { console.error(err.message); process.exitCode = 1; });
}

module.exports = { planRepair, repair, undo };
