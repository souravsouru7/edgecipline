"use strict";

const CAMPAIGN_TYPES = ["influencer", "festival", "general", "new_user", "other"];
const CAMPAIGN_STATUSES = ["draft", "active", "paused", "ended"];
const COUPON_STATUSES = ["active", "disabled"];
const DISCOUNT_TYPES = ["percent", "fixed"];
const CHECKOUT_SESSION_STATUSES = ["open", "paid", "expired", "superseded"];
const REDEMPTION_STATUSES = ["applied", "reversed"];
// Lifecycle of the coupon capacity a checkout holds: none (no coupon),
// reserved (held while the order is payable), redeemed (payment captured),
// released (expired / superseded / failed — capacity returned).
const COUPON_RESERVATION_STATES = ["none", "reserved", "redeemed", "released"];
const INFLUENCER_STATUSES = ["active", "inactive"];
// Plans that can be bought (Phase 3 tiers, monthly only).
const ORDERABLE_PLAN_TYPES = ["starter_monthly", "pro_monthly", "elite_monthly"];
// Every plan type a stored checkout / coupon / redemption may carry: the
// orderable tiers plus the retired single-level "Pro" durations, so existing
// documents keep validating when they are saved again.
const LEGACY_PLAN_TYPES = ["monthly", "3_months", "6_months"];
const KNOWN_PLAN_TYPES = [...ORDERABLE_PLAN_TYPES, ...LEGACY_PLAN_TYPES];

const PUBLIC_COUPON_ERROR = "This code isn't valid";
const MIN_PAYABLE_RUPEES = 1;
const CHECKOUT_SESSION_TTL_MS = 45 * 60 * 1000;
const ATTRIBUTION_COOKIE = "ec_aid";
const ATTRIBUTION_TTL_DAYS = 180;

function normalizeCouponCode(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, "")
    .toUpperCase();
}

function normalizeSlug(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function roundRupees(value) {
  return Math.round(Number(value));
}

module.exports = {
  CAMPAIGN_TYPES,
  CAMPAIGN_STATUSES,
  COUPON_STATUSES,
  DISCOUNT_TYPES,
  CHECKOUT_SESSION_STATUSES,
  REDEMPTION_STATUSES,
  COUPON_RESERVATION_STATES,
  INFLUENCER_STATUSES,
  ORDERABLE_PLAN_TYPES,
  LEGACY_PLAN_TYPES,
  KNOWN_PLAN_TYPES,
  PUBLIC_COUPON_ERROR,
  MIN_PAYABLE_RUPEES,
  CHECKOUT_SESSION_TTL_MS,
  ATTRIBUTION_COOKIE,
  ATTRIBUTION_TTL_DAYS,
  normalizeCouponCode,
  normalizeSlug,
  roundRupees,
};
