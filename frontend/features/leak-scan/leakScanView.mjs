// Free AI Leak Scan view helpers (build-plan job 13). Pure, no React.

export const LEAK_SCAN_MAX_IMAGES = 10;

const SYMBOL = { INR: "₹", USD: "$" };

export function currencySymbol(currency) {
  return SYMBOL[currency] || "₹";
}

export function formatMoney(amount, currency) {
  const n = Math.abs(Number(amount) || 0);
  const locale = currency === "USD" ? "en-US" : "en-IN";
  const digits = currency === "USD" && n < 1000 && !Number.isInteger(n) ? 2 : 0;
  return `${currencySymbol(currency)}${n.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

// The big line on the result card.
export function headline(scan) {
  if (!scan) return "";
  if (!(scan.totalCost > 0)) return "No big emotion leaks found";
  return `Emotions cost you ${formatMoney(scan.totalCost, scan.currency)}`;
}

// The plan price next to a locked scan, so the user can weigh it against
// what their leaks cost. Only for a ₹ offer from the server; null hides it.
export function offerLine(scan) {
  const offer = scan?.upgradeOffer;
  const cost = Number(scan?.totalCost);
  if (!scan?.detailsLocked || !offer || scan.currency !== "INR") return null;
  const amount = Number(offer.amount);
  const perDay = Number(offer.perDay);
  if (!(amount > 0) || !(perDay > 0) || !(cost > 0)) return null;
  const label = offer.tier === "elite" ? "Elite" : offer.tier === "starter" ? "Starter" : "Pro";
  if (cost >= amount) {
    return `${label} is ${formatMoney(amount, "INR")} a month, about ${formatMoney(perDay, "INR")} a day. That's less than these leaks cost you.`;
  }
  return `${label} shows each leak and the trades behind it, about ${formatMoney(perDay, "INR")} a day.`;
}

export function basisLine(scan) {
  if (!scan) return "";
  const n = Number(scan.tradesRead) || 0;
  const parts = [`Based on ${n} trade${n === 1 ? "" : "s"}`];
  if (scan.tradesFromJournal > 0) parts.push(`${scan.tradesFromJournal} from your journal`);
  return parts.join(" · ");
}

export function leakCountLine(leak) {
  const n = Number(leak?.count) || 0;
  return `${n} trade${n === 1 ? "" : "s"}`;
}

// Shown when a screenshot had no dates: revenge/overtrading need them.
export function datesNote(scan) {
  if (!scan || scan.hasDates) return null;
  return "Your screenshots had no dates, so only oversized losses were checked. Add order-history screenshots with times to catch revenge trades and overtrading.";
}

export function nextScanLine(quota) {
  if (!quota || quota.remaining > 0) return null;
  if (!quota.nextScanAt) return "You've used your free scan.";
  const d = new Date(quota.nextScanAt);
  if (Number.isNaN(d.getTime())) return "You've used your free scan.";
  return `Your next free scan is available on ${d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}.`;
}

// Check picked files before uploading. Returns { files, error }.
export function pickFiles(current, incoming, max = LEAK_SCAN_MAX_IMAGES) {
  const okType = (f) => /^image\/(jpeg|png|webp)$/.test(String(f?.type || ""));
  const added = Array.from(incoming || []);
  const bad = added.filter((f) => !okType(f));
  const merged = [...(current || []), ...added.filter(okType)];
  if (merged.length > max) {
    return { files: merged.slice(0, max), error: `You can add up to ${max} screenshots.` };
  }
  return { files: merged, error: bad.length ? "Only JPEG, PNG or WEBP screenshots work." : null };
}

// A readable message for a failed scan.
export function scanErrorMessage(err) {
  const code = err?.data?.errorCode;
  const msg = err?.data?.message || err?.message;
  if (code === "LEAK_SCAN_LIMIT" || code === "LEAK_SCAN_UNREADABLE" || code === "LEAK_SCAN_TOO_FEW_TRADES" || code === "WRONG_MARKET_TYPE") {
    return msg;
  }
  if (err?.status === 400 && msg) return msg;
  return "The scan didn't finish. Please try again — your free scan was not used.";
}
