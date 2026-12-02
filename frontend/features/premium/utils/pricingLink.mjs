// Every upgrade goes to /pricing with the plan picked (CLAUDE.md). Pure, tested.
//   pricingHref("pro", "coach-letter") → "/pricing?plan=pro&from=coach-letter"
// The Plans page highlights that plan; its button opens the payment sheet
// on that plan only, so the sheet just confirms and pays.

export const PAID_TIERS = Object.freeze(["starter", "pro", "elite"]);

/** "Pro" / "pro" / "PRO" → "pro"; anything else → null. */
export function normaliseTier(tierOrLabel) {
  const t = String(tierOrLabel || "").trim().toLowerCase();
  return PAID_TIERS.includes(t) ? t : null;
}

export function pricingHref(tierOrLabel, from) {
  const params = new URLSearchParams();
  const tier = normaliseTier(tierOrLabel);
  if (tier) params.set("plan", tier);
  if (from) params.set("from", String(from).slice(0, 40));
  const q = params.toString();
  return q ? `/pricing?${q}` : "/pricing";
}

/** The plan asked for in /pricing?plan=… (or null). */
export function requestedTier(searchParams) {
  const raw = typeof searchParams?.get === "function" ? searchParams.get("plan") : searchParams?.plan;
  return normaliseTier(raw);
}
