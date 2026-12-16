/* eslint-disable no-console */
"use strict";

// Read-only: how often each index has been used since the server last
// restarted ($indexStats). Run on production to find indexes that only cost
// writes and RAM. Nothing is created or dropped.
//
//   npm run indexes:usage                 every collection
//   npm run indexes:usage -- trades users only these collections
//
// "ops" resets when MongoDB restarts, so read it after the server has been up
// for at least a couple of weeks of normal traffic. An index with 0 ops over
// that time is a candidate to drop — still check the code before dropping.

const mongoose = require("mongoose");
const { appConfig } = require("../config");

const formatSize = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`);

async function main() {
  await mongoose.connect(appConfig.mongoUri, { serverSelectionTimeoutMS: 10000, readPreference: "secondaryPreferred" });
  const db = mongoose.connection.db;
  const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const names = only.length
    ? only
    : (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !n.startsWith("system.")).sort();

  const unused = [];
  for (const name of names) {
    const coll = db.collection(name);
    const [stats, sizes] = await Promise.all([
      coll.aggregate([{ $indexStats: {} }]).toArray(),
      db.command({ collStats: name }).then((s) => s.indexSizes || {}).catch(() => ({})),
    ]);
    if (!stats.length) continue;
    console.log(`\n${name}`);
    stats
      .sort((a, b) => Number(a.accesses.ops) - Number(b.accesses.ops))
      .forEach((s) => {
        const ops = Number(s.accesses.ops);
        const since = s.accesses.since ? new Date(s.accesses.since).toISOString().slice(0, 10) : "?";
        const size = sizes[s.name] != null ? formatSize(sizes[s.name]) : "";
        console.log(`  ${String(ops).padStart(10)} ops  ${size.padStart(9)}  ${s.name}  (since ${since})`);
        if (ops === 0 && s.name !== "_id_") unused.push(`${name}.${s.name}`);
      });
  }

  console.log(`\nUnused since last restart (${unused.length}):`);
  unused.forEach((n) => console.log(`  ${n}`));
  console.log("\nCheck unique and TTL indexes before dropping: they work even with 0 reads.");
  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(error.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
