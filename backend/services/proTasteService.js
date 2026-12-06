"use strict";

// 7-day Pro taste (Strategy PDF Section 5 #2, rule in config/entitlements.js
// PRO_TASTE): the first time an account holds an active Starter plan from any
// store (web, Play, App Store), it gets Pro for 7 days. Once per account.
//
// Called right after each provider writes its tier windows. One conditional
// update decides — it only matches while `proTaste` does not exist and the
// user holds a Starter window from that source covering now — so concurrent
// writes, replays and a second store can never grant it twice. Never throws:
// a grant failure must not break a payment.

const User = require("../models/Users");
const { PRO_TASTE } = require("../config/entitlements");
const { invalidateAuthCache } = require("./authCacheService");
const { logger } = require("../utils/logger");

const DAY_MS = 24 * 60 * 60 * 1000;

async function maybeGrantProTaste(userId, source, { session, now = new Date() } = {}) {
  if (!userId || !source) return { granted: false };
  try {
    const endsAt = new Date(now.getTime() + PRO_TASTE.days * DAY_MS);
    const result = await User.updateOne(
      {
        _id: userId,
        proTaste: { $exists: false },
        entitlements: {
          $elemMatch: {
            source,
            tier: PRO_TASTE.forTier,
            $or: [{ startsAt: null }, { startsAt: { $lte: now } }],
            expiresAt: { $gt: now },
          },
        },
      },
      { $set: { proTaste: { startsAt: now, endsAt, source } } },
      session ? { session } : {}
    );
    const granted = result.modifiedCount === 1;
    if (granted) {
      logger.info("PRO_TASTE_GRANTED", { userId: String(userId), source, endsAt });
      await invalidateAuthCache(userId).catch(() => {});
    }
    return { granted, endsAt: granted ? endsAt : null };
  } catch (error) {
    logger.warn("PRO_TASTE_GRANT_FAILED", { userId: String(userId), source, error: error?.message });
    return { granted: false };
  }
}

module.exports = { maybeGrantProTaste };
