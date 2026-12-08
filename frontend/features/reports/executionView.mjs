// Execution report view helpers (GET /reports/execution). Pure, for `node --test`.

const TIER_LABELS = { free: "Free", starter: "Starter", pro: "Pro", elite: "Elite" };

export const PERIODS = [
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
  { value: "365d", label: "1 year" },
];

// "loading" | "error" | "empty" | "ready"
export function executionState(data, { loading = false, failed = false } = {}) {
  if (loading) return "loading";
  if (failed || !data) return "error";
  if (!data.sample?.totalTrades) return "empty";
  return "ready";
}

// What the next plan adds, from the server's tierLimits block.
export function upgradeInfo(data) {
  const t = data?.tierLimits;
  if (!t?.upgradeTier) return null;
  return {
    tier: t.upgradeTier,
    tierLabel: TIER_LABELS[t.upgradeTier] || t.upgradeTier,
    unlocks: Array.isArray(t.unlocks) ? t.unlocks : [],
  };
}

// Which sections are hidden by plan (null from the server = locked).
export function lockedSections(data) {
  return {
    advanced: data?.bySetup === null || data?.bySession === null,
    detailed: data?.trades === null,
  };
}

// The three quality buckets as bars, largest share first is NOT applied —
// Great / Average / Poor keep their natural order.
export function qualityBars(distribution) {
  const d = distribution || {};
  return ["Great", "Average", "Poor"].map((key) => ({
    key,
    count: Number(d[key]?.count) || 0,
    pct: Number(d[key]?.pct) || 0,
    winRate: d[key]?.winRate ?? null,
    netPnL: d[key]?.netPnL ?? 0,
  }));
}

export const pctText = (v) => (v === null || v === undefined ? "—" : `${Math.round(Number(v))}%`);
export const rText = (v) => (v === null || v === undefined ? "—" : `${Number(v).toFixed(2)}R`);
export const rrText = (v) => (v === null || v === undefined ? "—" : `1:${Number(v).toFixed(2)}`);
