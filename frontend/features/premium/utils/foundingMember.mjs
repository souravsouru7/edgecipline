// Founding Member text (build-plan job 14). Pure, for `node --test`.
// `fm` is the server's { seat, since, lockedUntil, priceLocked } or null.
// `offer` is paywall-context's { seats, priceLockMonths }.

// Founding Member is hidden for now (founder's call, 2026-12-06). Seats are
// still recorded on the server, so turning this on later shows the right
// badges. NEXT_PUBLIC_SHOW_FOUNDING_MEMBER=true shows it again.
export function foundingMemberVisible() {
  return process.env.NEXT_PUBLIC_SHOW_FOUNDING_MEMBER === "true";
}

function shortDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function foundingBadge(fm) {
  return fm?.seat ? `Founding Member #${fm.seat}` : null;
}

export function foundingLockLine(fm) {
  if (!fm?.priceLocked || !fm.lockedUntil) return null;
  const date = shortDate(fm.lockedUntil);
  return date ? `Your price is locked until ${date}.` : null;
}

// Plans page offer for non-founders while spots are left.
export function foundingOfferLine(seatsLeft, offer) {
  const left = Number(seatsLeft);
  if (!offer?.seats || !Number.isFinite(left) || left <= 0) return null;
  return {
    title: `Founding offer — only ${left} spot${left === 1 ? "" : "s"} left`,
    text: `The first ${offer.seats} buyers get a Founding Member badge and today's price locked for ${offer.priceLockMonths} months.`,
  };
}
