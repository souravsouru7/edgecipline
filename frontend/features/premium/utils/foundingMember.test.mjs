import test from "node:test";
import assert from "node:assert/strict";
import { foundingBadge, foundingLockLine, foundingOfferLine } from "./foundingMember.mjs";

test("badge and lock line", () => {
  assert.equal(foundingBadge(null), null);
  assert.equal(foundingBadge({ seat: 37 }), "Founding Member #37");
  assert.equal(foundingLockLine({ seat: 37, priceLocked: true, lockedUntil: "2027-05-30T10:00:00.000Z" }), "Your price is locked until 30 May 2027.");
  assert.equal(foundingLockLine({ seat: 37, priceLocked: false, lockedUntil: "2027-05-30T10:00:00.000Z" }), null);
});

test("offer line only while spots are left", () => {
  const offer = { seats: 200, priceLockMonths: 6 };
  assert.deepEqual(foundingOfferLine(12, offer), {
    title: "Founding offer — only 12 spots left",
    text: "The first 200 buyers get a Founding Member badge and today's price locked for 6 months.",
  });
  assert.equal(foundingOfferLine(1, offer).title, "Founding offer — only 1 spot left");
  assert.equal(foundingOfferLine(0, offer), null);
  assert.equal(foundingOfferLine(null, offer), null);
  assert.equal(foundingOfferLine(5, null), null);
});
