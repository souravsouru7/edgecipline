// Leak Scan view helpers (build-plan job 13). Pure, no React.
// Scans per plan come from the server's `quota`, never a copy here.

import { TIER_LABELS } from "../premium/utils/entitlement.mjs";

// Only until the server's quota.maxImages is here.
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
  const label = TIER_LABELS[offer.tier] || "Pro";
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

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// "free scan" is only true on Free. Older servers send no tier: say "scan".
const scanWord = (quota) => (quota?.tier === "free" ? "free scan" : "scan");

export function nextScanLine(quota) {
  if (!quota || quota.remaining > 0) return null;
  const used = quota.limit > 1 ? `You've used all ${quota.limit} scans.` : `You've used your ${scanWord(quota)}.`;
  const d = quota.nextScanAt ? new Date(quota.nextScanAt) : null;
  if (!d || Number.isNaN(d.getTime())) return used;
  return `${used} You can scan again on ${d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}.`;
}

// "Pro plan: 3 of 4 scans left in this 30-day period."
export function quotaLine(quota) {
  if (!quota || !TIER_LABELS[quota.tier] || !(quota.limit > 0)) return null;
  const plan = quota.proTaste ? "Trying Pro free" : `${TIER_LABELS[quota.tier]} plan`;
  // Out of scans: nextScanLine already says so.
  if (!(quota.used > 0) || !(quota.remaining > 0)) return `${plan}: ${plural(quota.limit, "scan")} every ${quota.windowDays} days.`;
  return `${plan}: ${quota.remaining} of ${plural(quota.limit, "scan")} left in this ${quota.windowDays}-day period.`;
}

// What a scan shows on this plan. `access` is useEntitlement("leakScanDetails").
export function planResultLine(access) {
  if (!access || access.loading) return null;
  if (access.allowed) return "You'll see each leak, what it cost and which trades did it.";
  if (!access.requiredTierLabel) return null; // plan unknown: say nothing
  return `You'll see the total and which leaks we found. What each leak cost is part of ${access.requiredTierLabel}.`;
}

// Out of scans: the plan that would open more right now, or null. After a
// downgrade the next plan's limit can already be used up, so check that too.
export function moreScansOffer(quota) {
  const more = quota?.moreScans;
  if (!more || quota.remaining > 0 || !TIER_LABELS[more.tier] || !(more.scans > quota.used)) return null;
  const label = TIER_LABELS[more.tier];
  return { tier: more.tier, label, text: `${label} gives you ${plural(more.scans, "scan")} every ${quota.windowDays} days.` };
}

export function confirmLine(quota) {
  if (quota?.tier === "free") return "Your free scan is used once we read them.";
  if (quota?.remaining > 1) return `This uses 1 of the ${quota.remaining} scans you have left.`;
  if (quota?.remaining === 1) return "This uses your last scan for now.";
  return "This uses one scan.";
}

// The lock under a result. With one leak its cost is the total on screen, so
// only the trades behind it are still hidden.
export function lockCopy(scan) {
  return {
    tierLabel: TIER_LABELS[scan?.upgradeTier] || "Pro",
    ...(scan?.leaks?.length === 1
      ? { title: "The trades behind this leak", text: "See which trades did it." }
      : { title: "What each leak cost", text: "See the amount for each leak and which trades did it." }),
  };
}

// Latest scan per market. Older servers send only the newest one.
export function scansByMarket(data) {
  if (data?.scans) return data.scans;
  return data?.scan ? { [data.scan.marketType]: data.scan } : {};
}

const JUST_FINISHED_MS = 60 * 60 * 1000;

// The market to open on: the one in use, unless only the other has a result
// or a scan there just finished (people leave the page while it runs).
export function defaultScanMarket(data, currentMarket, now = Date.now()) {
  const age = now - new Date(data?.scan?.createdAt).getTime();
  if (age < JUST_FINISHED_MS) return data.scan.marketType;
  const scans = scansByMarket(data);
  return scans[currentMarket] || !data?.scan ? currentMarket : data.scan.marketType;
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
export function scanErrorMessage(err, quota) {
  const code = err?.data?.errorCode;
  const msg = err?.data?.message || err?.message;
  if (code === "LEAK_SCAN_LIMIT" || code === "LEAK_SCAN_UNREADABLE" || code === "LEAK_SCAN_TOO_FEW_TRADES" || code === "LEAK_SCAN_RUNNING" || code === "WRONG_MARKET_TYPE") {
    return msg;
  }
  // No answer from the scan: the server may still finish it and use the scan.
  if (err?.isTransportError || err?.isOffline || [408, 502, 504].includes(err?.status)) {
    return "We lost touch with the scan. It may still finish: open this page again in a few minutes to check before you try again.";
  }
  if (err?.status === 400 && msg) return msg;
  return `The scan didn't finish. Please try again — your ${scanWord(quota)} was not used.`;
}
