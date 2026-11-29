"use strict";

// Atomic, durable "take one if under the limit" counters (Phase 3).
//
//   tryIncrement: one conditional update — matches only while count < limit.
//   If the row does not exist yet the upsert inserts it at 1; if it exists at
//   the limit, the filter misses, the upsert collides with the unique
//   {user, key} index (E11000) and the caller is refused. Either way the
//   database alone decides, so concurrent requests cannot overshoot.

const UsageCounter = require("../models/UsageCounter");

async function tryIncrement(userId, key, limit, expiresAt) {
  if (!Number.isFinite(limit) || limit <= 0) return { ok: false, count: null };
  try {
    const row = await UsageCounter.findOneAndUpdate(
      { user: userId, key, count: { $lt: limit } },
      { $inc: { count: 1 }, $setOnInsert: { user: userId, key, expiresAt } },
      { upsert: true, new: true }
    ).lean();
    return { ok: true, count: row.count };
  } catch (error) {
    if (error?.code === 11000) {
      const row = await UsageCounter.findOne({ user: userId, key }).lean();
      return { ok: false, count: row?.count ?? limit };
    }
    throw error;
  }
}

async function decrement(userId, key) {
  await UsageCounter.updateOne({ user: userId, key, count: { $gt: 0 } }, { $inc: { count: -1 } });
}

async function read(userId, keys) {
  const rows = await UsageCounter.find({ user: userId, key: { $in: keys } }).select("key count").lean();
  const map = new Map(rows.map((r) => [r.key, r.count]));
  return Object.fromEntries(keys.map((k) => [k, map.get(k) || 0]));
}

// Short exclusive lease on (user, key): at most one holder until it is
// released or its lease expires. An expired lease can be taken over (a
// crashed holder never blocks for longer than ttlMs). Returns a token for
// release, or null when someone else holds it.
async function tryLock(userId, key, ttlMs) {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs);
  try {
    const row = await UsageCounter.findOneAndUpdate(
      { user: userId, key, $or: [{ count: { $lt: 1 } }, { expiresAt: { $lte: now } }] },
      { $set: { count: 1, expiresAt }, $setOnInsert: { user: userId, key } },
      { upsert: true, new: true }
    ).lean();
    return row ? expiresAt : null;
  } catch (error) {
    if (error?.code === 11000) return null;
    throw error;
  }
}

async function unlock(userId, key, token) {
  if (!token) return;
  await UsageCounter.updateOne({ user: userId, key, expiresAt: token }, { $set: { count: 0 } });
}

module.exports = { decrement, read, tryIncrement, tryLock, unlock };
