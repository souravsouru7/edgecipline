// Elite Monthly Review view state (GET/POST /reports/monthly). Pure, for `node --test`.

function errorCode(error) {
  const data = error?.data || error?.response?.data || {};
  return data.errorCode || data.code || null;
}

function errorStatus(error) {
  return error?.status || error?.response?.status || null;
}

// kind: "loading" | "locked" | "missing" (Elite, not generated yet) |
//       "error" | "ready"
export function monthlyState({ list, review, reviewError, loading = false, listFailed = false }) {
  if (loading) return { kind: "loading" };
  if (review) return { kind: "ready", review };
  const code = errorCode(reviewError);
  const status = errorStatus(reviewError);
  if (code === "TIER_REQUIRED" || status === 403) return { kind: "locked" };
  if (code === "MONTHLY_REVIEW_NOT_FOUND" || status === 404) {
    return list?.eligible === false ? { kind: "locked" } : { kind: "missing" };
  }
  if (!list && listFailed) return { kind: "error" };
  if (list?.eligible === false && !review) return { kind: "locked" };
  if (reviewError) return { kind: "error" };
  return { kind: "loading" };
}

// Headline numbers with the change against the previous month.
export function headlineStats(snapshot) {
  const p = snapshot?.performance || {};
  const d = snapshot?.vsPreviousMonth?.deltas || {};
  return {
    trades: p.trades ?? 0,
    tradesDelta: d.trades ?? null,
    netPnL: p.netPnL ?? 0,
    netDelta: d.netPnL ?? null,
    winRate: p.winRate ?? null,
    winRateDelta: d.winRate ?? null,
    profitFactor: p.profitFactor ?? null,
  };
}

export function deltaText(value, { suffix = "", money = null } = {}) {
  if (value === null || value === undefined || Number(value) === 0) return "same as last month";
  const n = Number(value);
  const body = money ? money(Math.abs(n)) : `${Math.abs(Math.round(n * 10) / 10)}${suffix}`;
  return `${n > 0 ? "▲" : "▼"} ${body} vs last month`;
}
