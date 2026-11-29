/**
 * One-shot script: grant an active subscription to a user by email.
 * Usage: node scripts/grantSubscription.js <email> <days>
 * Example: node scripts/grantSubscription.js soutavr5@gmail.com 365
 */

require("dotenv").config();
const mongoose = require("mongoose");
const User = require("../models/Users");
const EntitlementAdjustment = require("../models/EntitlementAdjustment");
const { syncRazorpayEntitlement } = require("../services/entitlementLedgerService");

const [email, daysArg] = process.argv.slice(2);
const days = parseInt(daysArg, 10) || 365;

if (!email) {
  console.error("Usage: node scripts/grantSubscription.js <email> [days]");
  process.exit(1);
}

(async () => {
  await mongoose.connect(process.env.MONGO_URI);

  const user = await User.findOne({ email });
  if (!user) {
    console.error(`No user found with email: ${email}`);
    await mongoose.disconnect();
    process.exit(1);
  }

  const now = new Date();
  const expiry = new Date(now);
  expiry.setDate(expiry.getDate() + days);

  // Record the grant in the entitlement ledger so it survives once the ledger
  // is enforced (a bare expiry write would be recomputed away).
  await EntitlementAdjustment.create({
    user: user._id,
    days,
    effectiveAt: now,
    source: "admin_extend",
    reason: "scripts/grantSubscription.js",
  });

  user.subscriptionStatus = "active";
  user.subscriptionPlan   = "yearly";
  user.subscriptionExpiry = expiry;
  await user.save();
  await syncRazorpayEntitlement(user._id, { source: "script_grant_subscription", now });
  const refreshed = await User.findById(user._id).select("subscriptionExpiry subscriptionStatus").lean();
  if (refreshed) {
    user.subscriptionExpiry = refreshed.subscriptionExpiry;
    user.subscriptionStatus = refreshed.subscriptionStatus;
  }

  console.log(`✓ Subscription granted`);
  console.log(`  Email  : ${user.email}`);
  console.log(`  Plan   : ${user.subscriptionPlan}`);
  console.log(`  Status : ${user.subscriptionStatus}`);
  console.log(`  Expiry : ${user.subscriptionExpiry.toDateString()}`);

  await mongoose.disconnect();
})();
