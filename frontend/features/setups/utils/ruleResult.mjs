// What a setup rule earned (GET /setups/rule-stats). Pure, for `node --test`.
// Matching mirrors backend/utils/setupRuleStats.js: trimmed, spaces squashed,
// case-insensitive.

const key = (s) => String(s ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** The stats row for one setup, or null. */
export function setupStatsFor(stats, setupName) {
  if (stats?.status !== "ready" || !Array.isArray(stats.setups)) return null;
  return stats.setups.find((s) => key(s.name) === key(setupName)) || null;
}

/**
 * The line under one rule.
 * @returns {null | { kind: "compare", followed, skipped } | { kind: "always", side: "followed"|"skipped", trades }}
 */
export function ruleResultFor(setupStats, ruleLabel) {
  if (!setupStats?.enough || !Array.isArray(setupStats.rules)) return null;
  const row = setupStats.rules.find((r) => key(r.label) === key(ruleLabel));
  if (!row) return null;
  const f = row.followed?.trades || 0;
  const s = row.skipped?.trades || 0;
  if (f === 0 && s === 0) return null;
  // Nothing to compare against: money alone would read as "this rule loses".
  if (s === 0) return { kind: "always", side: "followed", trades: f };
  if (f === 0) return { kind: "always", side: "skipped", trades: s };
  return { kind: "compare", followed: row.followed, skipped: row.skipped };
}

/** +$1,240 / −$412 / ₹3,200. Whole units at or above 100, cents below. */
export function formatMoney(pnl, currency = "$") {
  const n = Number(pnl) || 0;
  const abs = Math.abs(n);
  const locale = currency === "₹" ? "en-IN" : "en-US";
  const digits = abs >= 100 || Number.isInteger(abs) ? 0 : 2;
  const body = abs.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const sign = n > 0 ? "+" : n < 0 ? "−" : "";
  return `${sign}${currency}${body}`;
}

/** "Pro" for a locked response ({ status: "locked", upgradeTier: "pro" }), else null. */
export function lockedTierLabel(stats) {
  if (stats?.status !== "locked") return null;
  const t = String(stats.upgradeTier || "pro");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export const tradesLabel =(n) => `${n} trade${n === 1 ? "" : "s"}`;
