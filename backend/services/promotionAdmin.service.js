"use strict";

const mongoose = require("mongoose");
const ApiError = require("../utils/ApiError");
const Campaign = require("../models/Campaign");
const Coupon = require("../models/Coupon");
const Influencer = require("../models/Influencer");
const CouponRedemption = require("../models/CouponRedemption");
const AttributionTouch = require("../models/AttributionTouch");
const {
  CAMPAIGN_TYPES,
  CAMPAIGN_STATUSES,
  COUPON_STATUSES,
  DISCOUNT_TYPES,
  ORDERABLE_PLAN_TYPES,
  KNOWN_PLAN_TYPES,
  LEGACY_PLAN_TYPES,
  INFLUENCER_STATUSES,
  normalizeCouponCode,
  normalizeSlug,
} = require("../constants/promotions");
const { TIER_LABELS, TIER_PRICES_INR } = require("../constants/plans");

function objectIdOrNull(value) {
  if (!value) return null;
  if (!mongoose.Types.ObjectId.isValid(value)) {
    throw new ApiError(400, "Invalid identifier", "VALIDATION_ERROR");
  }
  return value;
}

function dateFilter(from, to) {
  const createdAt = {};
  if (from) createdAt.$gte = new Date(from);
  if (to) createdAt.$lte = new Date(to);
  return Object.keys(createdAt).length ? { createdAt } : {};
}

async function createInfluencer(body, adminId) {
  const slug = normalizeSlug(body.slug || body.name);
  if (!slug) throw new ApiError(400, "Influencer slug is required", "VALIDATION_ERROR");
  try {
    return await Influencer.create({
      name: String(body.name || "").trim(),
      slug,
      status: INFLUENCER_STATUSES.includes(body.status) ? body.status : "active",
      notes: body.notes || "",
      createdBy: adminId,
    });
  } catch (error) {
    if (error?.code === 11000) throw new ApiError(409, "Influencer slug already exists", "DUPLICATE_RESOURCE");
    throw error;
  }
}

async function updateInfluencer(id, body) {
  const influencer = await Influencer.findById(id);
  if (!influencer) throw new ApiError(404, "Influencer not found", "NOT_FOUND");
  if (body.name != null) influencer.name = String(body.name).trim();
  if (body.slug != null) influencer.slug = normalizeSlug(body.slug);
  if (INFLUENCER_STATUSES.includes(body.status)) influencer.status = body.status;
  if (body.notes != null) influencer.notes = body.notes;
  await influencer.save();
  return influencer;
}

async function createCampaign(body, adminId) {
  const slug = normalizeSlug(body.slug || body.name);
  if (!slug) throw new ApiError(400, "Campaign slug is required", "VALIDATION_ERROR");
  if (!CAMPAIGN_TYPES.includes(body.type)) {
    throw new ApiError(400, "Invalid campaign type", "VALIDATION_ERROR");
  }
  try {
    return await Campaign.create({
      name: String(body.name || "").trim(),
      slug,
      type: body.type,
      status: CAMPAIGN_STATUSES.includes(body.status) ? body.status : "draft",
      startsAt: body.startsAt || null,
      endsAt: body.endsAt || null,
      influencer: objectIdOrNull(body.influencerId),
      notes: body.notes || "",
      createdBy: adminId,
    });
  } catch (error) {
    if (error?.code === 11000) throw new ApiError(409, "Campaign slug already exists", "DUPLICATE_RESOURCE");
    throw error;
  }
}

async function updateCampaign(id, body) {
  const campaign = await Campaign.findById(id);
  if (!campaign) throw new ApiError(404, "Campaign not found", "NOT_FOUND");
  if (body.name != null) campaign.name = String(body.name).trim();
  if (body.slug != null) campaign.slug = normalizeSlug(body.slug);
  if (CAMPAIGN_TYPES.includes(body.type)) campaign.type = body.type;
  if (CAMPAIGN_STATUSES.includes(body.status)) campaign.status = body.status;
  if (body.startsAt !== undefined) campaign.startsAt = body.startsAt || null;
  if (body.endsAt !== undefined) campaign.endsAt = body.endsAt || null;
  assertWindowOrdered(campaign.startsAt, campaign.endsAt, "End date");
  if (body.influencerId !== undefined) campaign.influencer = objectIdOrNull(body.influencerId);
  if (body.notes != null) campaign.notes = body.notes;
  try {
    await campaign.save();
  } catch (error) {
    if (error?.code === 11000) throw new ApiError(409, "Campaign slug already exists", "DUPLICATE_RESOURCE");
    throw error;
  }
  return campaign;
}

// Display form of a code: what the admin typed, minus control characters and
// runs of whitespace (a tab or newline pasted into the field was stored as-is).
function displayCode(value) {
  return String(value || "").replace(/[\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim();
}

function assertWindowOrdered(startsAt, endsAt, endLabel) {
  if (startsAt && endsAt && new Date(startsAt) >= new Date(endsAt)) {
    throw new ApiError(400, `${endLabel} must be after the start date`, "VALIDATION_ERROR");
  }
}

// One field-level error, in the same shape the request validator uses, so the
// admin form can show it under the right input.
function fieldError(field, message) {
  return new ApiError(400, message, "VALIDATION_ERROR", [{ field: `body.${field}`, code: "custom", message }]);
}

// Old plan keys -> pro_monthly (the old paid level is Pro), duplicates removed.
function mapLegacyPlanTypes(plans) {
  const mapped = (Array.isArray(plans) ? plans : []).map((p) =>
    LEGACY_PLAN_TYPES.includes(p) ? "pro_monthly" : p
  );
  return [...new Set(mapped)].filter((p) => ORDERABLE_PLAN_TYPES.includes(p));
}

// "starter_monthly" -> { key, tier, label, price }
function planInfo(planType) {
  const tier = String(planType).split("_")[0];
  return { key: planType, tier, label: TIER_LABELS[tier] || tier, price: TIER_PRICES_INR[tier] };
}

/**
 * Rules that need the whole coupon, not just one field. `coupon` is the
 * merged result (stored values overlaid with the update), `existing` the
 * stored document on update (null on create).
 */
function assertCouponRules(coupon, existing = null, now = new Date()) {
  if (!DISCOUNT_TYPES.includes(coupon.discountType)) {
    throw fieldError("discountType", "Pick a discount type");
  }
  const value = Number(coupon.discountValue);
  if (!Number.isFinite(value) || value <= 0) {
    throw fieldError("discountValue", "Discount must be more than 0");
  }
  if (coupon.discountType === "percent" && (value > 99 || value < 1)) {
    throw fieldError("discountValue", "Percent off must be between 1 and 99");
  }

  const plans = Array.isArray(coupon.applicablePlanTypes) ? coupon.applicablePlanTypes : [];
  if (plans.some((p) => !ORDERABLE_PLAN_TYPES.includes(p))) {
    throw fieldError("applicablePlanTypes", "Pick Starter, Pro or Elite");
  }
  // No plans ticked = every plan the coupon can be used on.
  const usable = (plans.length ? plans : ORDERABLE_PLAN_TYPES).map(planInfo).sort((a, b) => a.price - b.price);
  const cheapest = usable[0];
  const dearest = usable[usable.length - 1];

  // A fixed discount at or above the plan price would make the plan free (the
  // quote then refuses it), so it must stay below the cheapest plan it covers.
  if (coupon.discountType === "fixed" && value >= cheapest.price) {
    throw fieldError("discountValue", `Discount must be less than ₹${cheapest.price} (${cheapest.label})`);
  }

  const minAmount = Number(coupon.minAmount) || 0;
  if (minAmount > dearest.price) {
    throw fieldError(
      "minAmount",
      `Lowest plan price is above every chosen plan. Use ₹${dearest.price} or less.`
    );
  }

  const maxRedemptions = coupon.maxRedemptions ? Number(coupon.maxRedemptions) : null;
  const maxPerUser = coupon.maxPerUser ? Number(coupon.maxPerUser) : 1;
  if (maxRedemptions && maxPerUser > maxRedemptions) {
    throw fieldError("maxPerUser", "Uses per user can't be more than total uses");
  }
  if (existing && maxRedemptions) {
    const used = (Number(existing.redemptionCount) || 0) + (Number(existing.reservedCount) || 0);
    if (maxRedemptions < used) {
      throw fieldError("maxRedemptions", `Already used ${used} times. Total uses must be ${used} or more.`);
    }
  }

  if (coupon.startsAt && coupon.expiresAt && new Date(coupon.startsAt) >= new Date(coupon.expiresAt)) {
    throw fieldError("expiresAt", "Expiry must be after the start date");
  }
  // Only a changed expiry has to be in the future; an old coupon that has
  // already expired can still be edited (e.g. to disable it).
  const expiryChanged =
    !existing || String(existing.expiresAt || "") !== String(coupon.expiresAt || "");
  if (expiryChanged && coupon.expiresAt && new Date(coupon.expiresAt) <= now) {
    throw fieldError("expiresAt", "Expiry must be in the future");
  }
}

async function createCoupon(body, adminId) {
  const codeNormalized = normalizeCouponCode(body.code);
  if (!codeNormalized) throw fieldError("code", "Coupon code is required");
  assertCouponRules(body);
  const campaign = await Campaign.findById(body.campaignId);
  if (!campaign) throw new ApiError(404, "Campaign not found", "NOT_FOUND");
  try {
    return await Coupon.create({
      codeNormalized,
      codeDisplay: displayCode(body.code),
      campaign: campaign._id,
      discountType: body.discountType,
      discountValue: Number(body.discountValue),
      startsAt: body.startsAt || null,
      expiresAt: body.expiresAt || null,
      status: COUPON_STATUSES.includes(body.status) ? body.status : "active",
      maxRedemptions: body.maxRedemptions || null,
      maxPerUser: body.maxPerUser || 1,
      minAmount: body.minAmount || 0,
      applicablePlanTypes: body.applicablePlanTypes || [],
      firstTimePayerOnly: Boolean(body.firstTimePayerOnly),
      excludeActiveSubscribers: Boolean(body.excludeActiveSubscribers),
      newPurchaseOnly: Boolean(body.newPurchaseOnly),
      createdBy: adminId,
    });
  } catch (error) {
    if (error?.code === 11000) throw new ApiError(409, "Coupon code already exists", "DUPLICATE_RESOURCE");
    throw error;
  }
}

async function updateCoupon(id, body) {
  const coupon = await Coupon.findById(id);
  if (!coupon) throw new ApiError(404, "Coupon not found", "NOT_FOUND");
  if (coupon.redemptionCount > 0 && body.code) {
    const next = normalizeCouponCode(body.code);
    if (next && next !== coupon.codeNormalized) {
      throw new ApiError(409, "Cannot rename a coupon that has already been redeemed", "COUPON_LOCKED");
    }
  }
  if (body.code) {
    coupon.codeNormalized = normalizeCouponCode(body.code);
    coupon.codeDisplay = displayCode(body.code);
  }
  const before = {
    expiresAt: coupon.expiresAt,
    redemptionCount: coupon.redemptionCount,
    reservedCount: coupon.reservedCount,
  };
  if (DISCOUNT_TYPES.includes(body.discountType)) coupon.discountType = body.discountType;
  if (body.discountValue != null) coupon.discountValue = Number(body.discountValue);
  if (body.startsAt !== undefined) coupon.startsAt = body.startsAt || null;
  if (body.expiresAt !== undefined) coupon.expiresAt = body.expiresAt || null;
  if (COUPON_STATUSES.includes(body.status)) coupon.status = body.status;
  if (body.maxRedemptions !== undefined) coupon.maxRedemptions = body.maxRedemptions || null;
  if (body.maxPerUser != null) coupon.maxPerUser = body.maxPerUser;
  if (body.minAmount != null) coupon.minAmount = body.minAmount;
  if (body.applicablePlanTypes) coupon.applicablePlanTypes = body.applicablePlanTypes;
  if (body.firstTimePayerOnly != null) coupon.firstTimePayerOnly = Boolean(body.firstTimePayerOnly);
  if (body.excludeActiveSubscribers != null) {
    coupon.excludeActiveSubscribers = Boolean(body.excludeActiveSubscribers);
  }
  if (body.newPurchaseOnly != null) coupon.newPurchaseOnly = Boolean(body.newPurchaseOnly);
  // Retired plan keys (monthly / 3_months / 6_months) can no longer match a
  // checkout. They were all the old single paid level, which is Pro now, so a
  // re-saved coupon keeps its meaning instead of opening up to every plan.
  coupon.applicablePlanTypes = mapLegacyPlanTypes(coupon.applicablePlanTypes);
  assertCouponRules(coupon, before);
  if (body.campaignId) {
    const campaign = await Campaign.findById(body.campaignId);
    if (!campaign) throw new ApiError(404, "Campaign not found", "NOT_FOUND");
    coupon.campaign = campaign._id;
  }
  try {
    await coupon.save();
  } catch (error) {
    if (error?.code === 11000) throw new ApiError(409, "Coupon code already exists", "DUPLICATE_RESOURCE");
    throw error;
  }
  return coupon;
}

function redemptionMatch(query) {
  const match = { status: "applied", ...dateFilter(query.from, query.to) };
  if (query.campaignId) match.campaign = objectIdOrNull(query.campaignId);
  if (query.influencerId) match.influencer = objectIdOrNull(query.influencerId);
  if (query.couponId) match.coupon = objectIdOrNull(query.couponId);
  if (query.planType && KNOWN_PLAN_TYPES.includes(query.planType)) match.planType = query.planType;
  return match;
}

async function overview(query = {}) {
  const match = redemptionMatch(query);
  const [campaigns, activeCampaigns, redemptionAgg, touches, byPlanAgg] = await Promise.all([
    Campaign.countDocuments(),
    Campaign.countDocuments({ status: "active" }),
    CouponRedemption.aggregate([
      { $match: match },
      {
        $group: {
          _id: null,
          redemptions: { $sum: 1 },
          paidUsers: { $addToSet: "$user" },
          revenue: { $sum: "$chargedAmount" },
          discount: { $sum: "$discountAmount" },
        },
      },
    ]),
    AttributionTouch.countDocuments({
      source: "ref",
      ...dateFilter(query.from, query.to),
    }),
    CouponRedemption.aggregate([
      { $match: match },
      {
        $group: {
          _id: "$planType",
          redemptions: { $sum: 1 },
          revenue: { $sum: "$chargedAmount" },
          discount: { $sum: "$discountAmount" },
        },
      },
      { $sort: { revenue: -1 } },
    ]),
  ]);

  const stats = redemptionAgg[0] || { redemptions: 0, paidUsers: [], revenue: 0, discount: 0 };
  const paidUsers = Array.isArray(stats.paidUsers) ? stats.paidUsers.length : 0;
  return {
    totalCampaigns: campaigns,
    activeCampaigns,
    totalCouponUsage: stats.redemptions,
    referralTouches: touches,
    paidConversions: paidUsers,
    revenue: stats.revenue,
    discountAmount: stats.discount,
    conversionRate: touches > 0 ? paidUsers / touches : null,
    byPlan: (Array.isArray(byPlanAgg) ? byPlanAgg : []).map((row) => ({
      planType: row._id,
      redemptions: row.redemptions,
      revenue: row.revenue,
      discount: row.discount,
    })),
  };
}

async function campaignMetrics(campaignId, query = {}) {
  const campaign = await Campaign.findById(campaignId).populate("influencer", "name slug").lean();
  if (!campaign) throw new ApiError(404, "Campaign not found", "NOT_FOUND");
  const match = { ...redemptionMatch(query), campaign: campaign._id };
  const [agg, coupons, touches] = await Promise.all([
    CouponRedemption.aggregate([
      { $match: match },
      {
        $group: {
          _id: null,
          usage: { $sum: 1 },
          paidUsers: { $addToSet: "$user" },
          revenue: { $sum: "$chargedAmount" },
          discount: { $sum: "$discountAmount" },
        },
      },
    ]),
    Coupon.find({ campaign: campaign._id }).select("codeDisplay codeNormalized status redemptionCount").lean(),
    AttributionTouch.countDocuments({
      campaign: campaign._id,
      ...dateFilter(query.from, query.to),
    }),
  ]);
  const stats = agg[0] || { usage: 0, paidUsers: [], revenue: 0, discount: 0 };
  const paid = stats.paidUsers?.length || 0;
  return {
    campaign,
    coupons,
    usersAcquired: touches,
    couponUsage: stats.usage,
    paidUsers: paid,
    conversionRate: touches > 0 ? paid / touches : null,
    revenue: stats.revenue,
    discountAmount: stats.discount,
  };
}

async function influencerMetrics(influencerId, query = {}) {
  const influencer = await Influencer.findById(influencerId).lean();
  if (!influencer) throw new ApiError(404, "Influencer not found", "NOT_FOUND");
  const touchMatch = { influencer: influencer._id, ...dateFilter(query.from, query.to) };
  const [touches, signups, redemptions] = await Promise.all([
    AttributionTouch.countDocuments(touchMatch),
    AttributionTouch.distinct("user", { ...touchMatch, user: { $ne: null } }),
    CouponRedemption.aggregate([
      { $match: { ...redemptionMatch(query), influencer: influencer._id } },
      {
        $group: {
          _id: null,
          couponUsers: { $addToSet: "$user" },
          paid: { $sum: 1 },
          revenue: { $sum: "$chargedAmount" },
        },
      },
    ]),
  ]);
  const stats = redemptions[0] || { couponUsers: [], paid: 0, revenue: 0 };
  const signupCount = signups.length;
  const paidUsers = stats.couponUsers?.length || 0;
  return {
    influencer,
    referralUsers: touches,
    signups: signupCount,
    couponUsers: paidUsers,
    paidUsers,
    conversionRate: signupCount > 0 ? paidUsers / signupCount : null,
    revenue: stats.revenue,
  };
}

async function listRedemptions(query = {}) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || 50));
  const match = redemptionMatch(query);
  if (query.status === "reversed") match.status = "reversed";
  const [items, total] = await Promise.all([
    CouponRedemption.find(match)
      .populate("user", "name email")
      .populate("coupon", "codeDisplay")
      .populate("campaign", "name type")
      .populate("influencer", "name slug")
      .populate("payment", "status planType amount")
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    CouponRedemption.countDocuments(match),
  ]);
  return { redemptions: items, total, page, limit };
}

async function listCampaigns() {
  return Campaign.find().populate("influencer", "name slug").sort({ createdAt: -1 }).lean();
}

async function listCoupons(query = {}) {
  const filter = {};
  if (query.campaignId) filter.campaign = objectIdOrNull(query.campaignId);
  return Coupon.find(filter).populate("campaign", "name type status").sort({ createdAt: -1 }).lean();
}

async function listInfluencers() {
  return Influencer.find().sort({ name: 1 }).lean();
}

module.exports = {
  createInfluencer,
  updateInfluencer,
  listInfluencers,
  createCampaign,
  updateCampaign,
  listCampaigns,
  createCoupon,
  updateCoupon,
  listCoupons,
  overview,
  campaignMetrics,
  influencerMetrics,
  listRedemptions,
  mapLegacyPlanTypes,
};
