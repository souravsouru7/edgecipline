// Plans page view helpers. Pure, for `node --test`.

// Feature lines as { title, detail }. Newer servers send `featureItems`;
// older ones only `features` (strings) — split those at " — " the same way.
export function cardItems(plan) {
  if (Array.isArray(plan?.featureItems) && plan.featureItems.length > 0) return plan.featureItems;
  if (!Array.isArray(plan?.features)) return [];
  return plan.features.map((line) => {
    const text = String(line);
    const at = text.indexOf(" — ");
    return at === -1 ? { title: text, detail: null } : { title: text.slice(0, at), detail: text.slice(at + 3) };
  });
}

// "≈ ₹23/day" chip next to a paid price. Skipped when the value line already
// talks in per-day money (Starter's "₹11 a day — …") so it isn't said twice.
export function perDayChip(plan) {
  const amount = Number(plan?.amount);
  const days = Number(plan?.days) || 30;
  if (!plan || plan.tier === "free" || !Number.isFinite(amount) || amount <= 0) return null;
  if (/a day/i.test(String(plan.valueLine || ""))) return null;
  return `≈ ₹${Math.floor(amount / days)}/day`;
}

// The Free card's button: never a purchase.
export function freeCardAction(plan) {
  if (plan?.current) return { label: "Your current plan", disabled: true, badge: "Current plan", note: null };
  return { label: "Included in every plan", disabled: true, badge: null, note: null };
}

// One comparison-table cell: true → ✓, false/null → —, text → the text.
export function comparisonCell(value) {
  if (value === true) return { kind: "yes" };
  if (value === false || value === null || value === undefined || value === "") return { kind: "no" };
  return { kind: "text", text: String(value) };
}

// Founding offer meter: how many of the seats are gone.
export function seatsProgress(seatsLeft, offer) {
  const total = Number(offer?.seats);
  const left = Number(seatsLeft);
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(left) || left <= 0) return null;
  const clampedLeft = Math.min(left, total);
  const taken = total - clampedLeft;
  return { left: clampedLeft, total, taken, pct: Math.max(4, Math.round((taken / total) * 100)) };
}
