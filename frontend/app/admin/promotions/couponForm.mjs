// Admin › Promotions: coupon form helpers (pure, tested in couponForm.test.mjs).
// The API is the authority on every rule; these checks only let the form show
// the same message under the right field before a round trip.

// Plans a coupon can be limited to. Prices mirror TIER_PRICES_INR in
// backend/constants/plans.js.
export const PLANS = [
  { key: "starter_monthly", label: "Starter", price: 349 },
  { key: "pro_monthly", label: "Pro", price: 699 },
  { key: "elite_monthly", label: "Elite", price: 999 },
];

// Retired plan keys still found on old coupons and redemptions. They were the
// single paid level that is Pro today.
const OLD_PLAN_LABELS = {
  monthly: "Pro monthly (old)",
  "3_months": "Pro 3 months (old)",
  "6_months": "Pro 6 months (old)",
  yearly: "Pro yearly (old)",
  custom: "Custom",
};

export function planLabel(key) {
  const plan = PLANS.find((p) => p.key === key);
  if (plan) return plan.label;
  return OLD_PLAN_LABELS[key] || (key ? String(key) : "—");
}

export const isOldPlan = (key) => !PLANS.some((p) => p.key === key);

export const CAMPAIGN_TYPES = [
  { value: "general", label: "General" },
  { value: "festival", label: "Festival" },
  { value: "influencer", label: "Influencer" },
  { value: "new_user", label: "New users" },
  { value: "other", label: "Other" },
];

export const CAMPAIGN_STATUSES = [
  { value: "draft", label: "Draft" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "ended", label: "Ended" },
];

export const labelFor = (list, value) => list.find((o) => o.value === value)?.label || value || "—";

export const EMPTY_CAMPAIGN = { name: "", type: "general", status: "active", startsAt: "", endsAt: "", influencerId: "" };

export const EMPTY_COUPON = {
  code: "",
  campaignId: "",
  discountType: "percent",
  discountValue: "20",
  startsAt: "",
  expiresAt: "",
  maxRedemptions: "",
  maxPerUser: "1",
  minAmount: "",
  applicablePlanTypes: [],
  firstTimePayerOnly: false,
  excludeActiveSubscribers: false,
  newPurchaseOnly: false,
};

// <input type="datetime-local"> works in the admin's local time; the API
// stores UTC, so convert on the way out and back.
export function toLocalInput(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(value) {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

export function formatWhen(value) {
  return value ? new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—";
}

export function formatWindow(startsAt, endsAt) {
  if (!startsAt && !endsAt) return "Always";
  if (!endsAt) return `From ${formatWhen(startsAt)}`;
  if (!startsAt) return `Until ${formatWhen(endsAt)}`;
  return `${formatWhen(startsAt)} → ${formatWhen(endsAt)}`;
}

/**
 * Stored coupon → form values. Old plan keys become Pro (what the server does
 * on save, so the form shows what will be stored); `hadOldPlans` lets the form
 * say so.
 */
export function couponToForm(c) {
  const stored = Array.isArray(c.applicablePlanTypes) ? c.applicablePlanTypes : [];
  const hadOldPlans = stored.some(isOldPlan);
  const plans = [...new Set(stored.map((p) => (isOldPlan(p) ? "pro_monthly" : p)))];
  return {
    form: {
      code: c.codeDisplay || c.codeNormalized || "",
      campaignId: c.campaign?._id || c.campaign || "",
      discountType: c.discountType || "percent",
      discountValue: c.discountValue != null ? String(c.discountValue) : "",
      startsAt: toLocalInput(c.startsAt),
      expiresAt: toLocalInput(c.expiresAt),
      maxRedemptions: c.maxRedemptions != null ? String(c.maxRedemptions) : "",
      maxPerUser: c.maxPerUser != null ? String(c.maxPerUser) : "1",
      minAmount: c.minAmount ? String(c.minAmount) : "",
      applicablePlanTypes: plans,
      firstTimePayerOnly: Boolean(c.firstTimePayerOnly),
      excludeActiveSubscribers: Boolean(c.excludeActiveSubscribers),
      newPurchaseOnly: Boolean(c.newPurchaseOnly),
    },
    hadOldPlans,
  };
}

const blank = (v) => v === "" || v == null;

/**
 * Form → API body. Create: blank numbers are left out. Update: a blank total
 * cap is sent as "" (clears it) and blank dates as "" (clears them).
 */
export function couponPayload(form, { forUpdate = false } = {}) {
  const num = (v) => (blank(v) ? "" : Number(v));
  const body = {
    code: form.code.trim(),
    campaignId: form.campaignId,
    discountType: form.discountType,
    discountValue: Number(form.discountValue),
    startsAt: fromLocalInput(form.startsAt),
    expiresAt: fromLocalInput(form.expiresAt),
    maxRedemptions: num(form.maxRedemptions),
    maxPerUser: num(form.maxPerUser),
    minAmount: num(form.minAmount),
    applicablePlanTypes: form.applicablePlanTypes.filter((p) => !isOldPlan(p)),
    firstTimePayerOnly: form.firstTimePayerOnly,
    excludeActiveSubscribers: form.excludeActiveSubscribers,
    newPurchaseOnly: form.newPurchaseOnly,
  };
  if (!forUpdate) {
    for (const k of ["maxRedemptions", "maxPerUser", "minAmount", "startsAt", "expiresAt"]) {
      if (blank(body[k])) delete body[k];
    }
  } else {
    if (body.maxPerUser === "") delete body.maxPerUser;
    if (body.minAmount === "") body.minAmount = 0;
    body.startsAt = form.startsAt ? body.startsAt : "";
    body.expiresAt = form.expiresAt ? body.expiresAt : "";
  }
  return body;
}

const isWhole = (n) => Number.isInteger(n);

/**
 * Same rules as the API (backend/services/promotionAdmin.service.js
 * assertCouponRules + the request schema). Returns { field: message }.
 * `existing` is the stored coupon when editing.
 */
export function validateCoupon(form, { existing = null, now = new Date() } = {}) {
  const errors = {};
  const code = form.code.trim();
  if (!code) errors.code = "Enter a code";
  else if (code.replace(/\s+/g, "").length > 32) errors.code = "Use 32 characters or fewer";

  if (!form.campaignId) errors.campaignId = "Pick a campaign";

  const value = Number(form.discountValue);
  const plans = PLANS.filter((p) => (form.applicablePlanTypes.length ? form.applicablePlanTypes.includes(p.key) : true));
  const cheapest = plans[0];
  const dearest = plans[plans.length - 1];

  if (blank(form.discountValue) || !Number.isFinite(value) || value <= 0) {
    errors.discountValue = "Enter a discount above 0";
  } else if (form.discountType === "percent" && (value < 1 || value > 99)) {
    errors.discountValue = "Percent off must be between 1 and 99";
  } else if (form.discountType === "fixed" && !isWhole(value)) {
    errors.discountValue = "Use whole rupees";
  } else if (form.discountType === "fixed" && value >= cheapest.price) {
    errors.discountValue = `Discount must be less than ₹${cheapest.price} (${cheapest.label})`;
  }

  const start = form.startsAt ? new Date(form.startsAt) : null;
  const end = form.expiresAt ? new Date(form.expiresAt) : null;
  if (start && end && start >= end) {
    errors.expiresAt = "Expiry must be after the start date";
  } else if (end) {
    const unchanged = existing && toLocalInput(existing.expiresAt) === form.expiresAt;
    if (!unchanged && end <= now) errors.expiresAt = "Expiry must be in the future";
  }

  const total = blank(form.maxRedemptions) ? null : Number(form.maxRedemptions);
  const perUser = blank(form.maxPerUser) ? 1 : Number(form.maxPerUser);
  if (total !== null && (!isWhole(total) || total < 1)) {
    errors.maxRedemptions = "Use a whole number of 1 or more";
  } else if (total !== null && existing) {
    const used = (Number(existing.redemptionCount) || 0) + (Number(existing.reservedCount) || 0);
    if (total < used) errors.maxRedemptions = `Already used ${used} times. Total uses must be ${used} or more.`;
  }
  if (!isWhole(perUser) || perUser < 1) {
    errors.maxPerUser = "Use a whole number of 1 or more";
  } else if (total !== null && !errors.maxRedemptions && perUser > total) {
    errors.maxPerUser = "Uses per user can't be more than total uses";
  }

  if (!blank(form.minAmount)) {
    const min = Number(form.minAmount);
    if (!Number.isFinite(min) || min < 0) errors.minAmount = "Use 0 or more";
    else if (min > dearest.price) {
      errors.minAmount = `Lowest plan price is above every chosen plan. Use ₹${dearest.price} or less.`;
    }
  }
  return errors;
}

/** API error details ([{ field: "body.x", message }]) → { x: message }. */
export function fieldErrorsFrom(error) {
  const out = {};
  for (const d of Array.isArray(error?.details) ? error.details : []) {
    const key = String(d.field || "").replace(/^body\./, "").split(".")[0];
    if (key && !out[key]) out[key] = d.message;
  }
  return out;
}

export function describeDiscount(c) {
  return c.discountType === "percent" ? `${c.discountValue}% off` : `₹${c.discountValue} off`;
}

export function describeRules(c) {
  const parts = [];
  if (c.applicablePlanTypes?.length) parts.push(c.applicablePlanTypes.map(planLabel).join(" / "));
  else parts.push("All plans");
  if (c.minAmount > 0) parts.push(`plan ₹${c.minAmount}+`);
  if (c.maxPerUser && c.maxPerUser !== 1) parts.push(`${c.maxPerUser} per user`);
  if (c.firstTimePayerOnly) parts.push("first payment only");
  if (c.excludeActiveSubscribers) parts.push("not for paid users");
  else if (c.newPurchaseOnly) parts.push("new buyers and upgrades");
  return parts.join(" · ");
}

/** Has the form changed from where it started? (unsaved-changes guard) */
export function isDirty(form, initial) {
  return JSON.stringify(form) !== JSON.stringify(initial);
}
