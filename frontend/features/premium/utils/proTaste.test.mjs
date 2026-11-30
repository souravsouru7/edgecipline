import test from "node:test";
import assert from "node:assert/strict";
import { PRO_TASTE_WELCOME, proTasteBanner } from "./proTaste.mjs";

test("banner while the taste is active", () => {
  assert.deepEqual(proTasteBanner({ active: true, daysLeft: 5 }), {
    title: "You're trying Pro free — 5 days left.",
    text: "Keep Pro for ₹699/month, or go back to Starter when it ends.",
    cta: "Keep Pro",
  });
  assert.equal(proTasteBanner({ active: true, daysLeft: 1 }).title, "You're trying Pro free — 1 day left.");
});

test("nothing when inactive or never had", () => {
  assert.equal(proTasteBanner({ active: false, daysLeft: 0 }), null);
  assert.equal(proTasteBanner(null), null);
  assert.match(PRO_TASTE_WELCOME, /7 days/);
});
