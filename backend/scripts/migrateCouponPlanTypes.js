"use strict";

require("dotenv").config();

// One-off: move coupons off the retired plan keys.
//
// Coupons created before the three tiers may limit themselves to
// "monthly" / "3_months" / "6_months". Checkout now only sells
// starter_monthly / pro_monthly / elite_monthly, so those coupons can never
// match a plan and silently stop working. Every old paid plan was the single
// paid level that is now Pro, so each old key becomes "pro_monthly"
// (duplicates removed). A coupon with only old keys becomes Pro-only, never
// "all plans", so no coupon gets wider than it was.
//
// Run modes:
//   node backend/scripts/migrateCouponPlanTypes.js           → dry run (prints what would change)
//   node backend/scripts/migrateCouponPlanTypes.js --apply   → write
//
// Idempotent: coupons with no old keys are never touched.

const mongoose = require("mongoose");
const connectDB = require("../config/db");
const Coupon = require("../models/Coupon");
const { LEGACY_PLAN_TYPES } = require("../constants/promotions");
const { mapLegacyPlanTypes } = require("../services/promotionAdmin.service");

const APPLY = process.argv.includes("--apply");

async function main() {
  await connectDB();
  const coupons = await Coupon.find({ applicablePlanTypes: { $in: LEGACY_PLAN_TYPES } })
    .select("codeDisplay applicablePlanTypes")
    .lean();

  console.log(`[coupon-plan-migrate] ${coupons.length} coupon(s) use old plan keys${APPLY ? "" : " (dry run)"}`);
  let changed = 0;
  for (const coupon of coupons) {
    const next = mapLegacyPlanTypes(coupon.applicablePlanTypes);
    console.log(`  ${coupon.codeDisplay}: [${coupon.applicablePlanTypes.join(", ")}] → [${next.join(", ")}]`);
    if (APPLY) {
      // updateOne skips the save hooks on purpose: only this field changes.
      await Coupon.updateOne({ _id: coupon._id }, { $set: { applicablePlanTypes: next } });
      changed += 1;
    }
  }
  console.log(APPLY ? `[coupon-plan-migrate] updated ${changed}` : "[coupon-plan-migrate] run again with --apply to write");
}

main()
  .catch((error) => {
    console.error("[coupon-plan-migrate] failed:", error);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
