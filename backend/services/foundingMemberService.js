"use strict";

// Founding Member (build-plan job 14, rule in config/entitlements.js
// FOUNDING_MEMBER): the first 200 paying buyers on any store get seat #N, a
// badge, and the prices they bought at locked for 6 months.
//
// Called AFTER a purchase is committed (never inside a payment transaction:
// every buyer touches the same counter document, and a write conflict there
// must never be able to fail someone's payment). Never throws.
//
//   1. the user must hold an active PAID window from a store source (admin
//      grants and trials are other sources) and not be a founder yet;
//   2. one conditional $inc takes the next seat while count < seats, so
//      parallel buyers get distinct numbers and never pass 200;
//   3. the seat is written only if the user still has none. If the same user
//      won a race against themself the extra seat is simply unused — seats
//      are never handed back, so a number can never be given out twice.

const User = require("../models/Users");
const GlobalCounter = require("../models/GlobalCounter");
const { FOUNDING_MEMBER } = require("../config/entitlements");
const { PAID_TIERS, TIER_PRICES_INR } = require("../constants/plans");
const { addMonthsUtc } = require("../utils/foundingMember");
const { invalidateAuthCache } = require("./authCacheService");
const { logger } = require("../utils/logger");

const COUNTER_ID = "founding_member";

async function ensureCounter() {
  try {
    await GlobalCounter.updateOne({ _id: COUNTER_ID }, { $setOnInsert: { count: 0 } }, { upsert: true });
  } catch (error) {
    if (error?.code !== 11000) throw error; // a parallel first insert won
  }
}

async function seatsLeft() {
  const row = await GlobalCounter.findById(COUNTER_ID).select("count").lean();
  return Math.max(0, FOUNDING_MEMBER.seats - (row?.count || 0));
}

async function maybeGrantFoundingMember(userId, source, { now = new Date() } = {}) {
  if (!userId || !FOUNDING_MEMBER.sources.includes(source)) return { granted: false };
  try {
    const eligible = await User.exists({
      _id: userId,
      foundingMember: { $exists: false },
      entitlements: {
        $elemMatch: {
          source,
          tier: { $in: PAID_TIERS },
          $or: [{ startsAt: null }, { startsAt: { $lte: now } }],
          expiresAt: { $gt: now },
        },
      },
    });
    if (!eligible) return { granted: false };

    await ensureCounter();
    const counter = await GlobalCounter.findOneAndUpdate(
      { _id: COUNTER_ID, count: { $lt: FOUNDING_MEMBER.seats } },
      { $inc: { count: 1 } },
      { returnDocument: "after" }
    ).lean();
    if (!counter) return { granted: false, full: true };

    const seat = counter.count;
    const foundingMember = {
      seat,
      since: now,
      lockedUntil: addMonthsUtc(now, FOUNDING_MEMBER.priceLockMonths),
      lockedPrices: { ...TIER_PRICES_INR },
      source,
    };
    const result = await User.updateOne({ _id: userId, foundingMember: { $exists: false } }, { $set: { foundingMember } });
    if (result.modifiedCount !== 1) {
      logger.warn("FOUNDING_MEMBER_SEAT_UNUSED", { userId: String(userId), seat });
      return { granted: false };
    }
    logger.info("FOUNDING_MEMBER_GRANTED", { userId: String(userId), seat, source });
    await invalidateAuthCache(userId).catch(() => {});
    return { granted: true, seat };
  } catch (error) {
    logger.warn("FOUNDING_MEMBER_GRANT_FAILED", { userId: String(userId), source, error: error?.message });
    return { granted: false };
  }
}

module.exports = { COUNTER_ID, maybeGrantFoundingMember, seatsLeft };
