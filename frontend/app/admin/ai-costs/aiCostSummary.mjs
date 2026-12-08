// Plain-language view of the admin AI cost data. Pure, for `node --test`.
// `data` is the GET /api/admin/ai-usage/costs response.

// What one paying user may cost in AI a month: half of what we keep from
// the plan (Starter ₹250, Pro ₹500, Elite ₹720 net).
export const AI_BUDGET_PER_USER_INR = Object.freeze({ starter: 125, pro: 250, elite: 360 });

export const FEATURE_NAMES = Object.freeze({
  coach: "AI Coach answers",
  coach_summary: "Coach chat memory",
  trade_vision: "Screenshot reads",
  trade_vision_escalation: "Second look at Indian screenshots",
  trade_text: "Screenshot reads (text)",
  trade_text_openai: "Screenshot reads (backup)",
  ocr_vision: "Text reading (Cloud Vision)",
  weekly_report: "Weekly reports",
  monthly_review: "Monthly reviews",
  trading_dna: "Trading DNA",
  reflection: "Reflection feedback",
  mind_progress: "Mind Score line",
  loss_debrief: "Loss debriefs",
  premarket_plan: "Pre-market plans",
  coach_letter: "Coach letters",
  leak_scan: "Leak Scans",
});

export const featureName = (key) => FEATURE_NAMES[key] || String(key || "Other").replace(/_/g, " ");

const DAY_MS = 86400000;
export const isoDay = (d) => d.toISOString().slice(0, 10);

// Rupees, easy to read: ₹0, ₹0.39, ₹6.30, ₹1,240.
export function rupees(value) {
  const v = Number(value) || 0;
  if (v === 0) return "₹0";
  if (Math.abs(v) < 0.01) return "under ₹0.01";
  return `₹${v.toLocaleString("en-IN", { minimumFractionDigits: v < 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

export const count = (n) => (Number(n) || 0).toLocaleString("en-IN");

// Period presets → { from, to } as YYYY-MM-DD.
export function periodRange(key, today = new Date()) {
  const to = isoDay(today);
  if (key === "7d") return { from: isoDay(new Date(today.getTime() - 6 * DAY_MS)), to };
  if (key === "month") return { from: `${to.slice(0, 7)}-01`, to };
  return { from: isoDay(new Date(today.getTime() - 29 * DAY_MS)), to };
}

export function rangeDays(from, to) {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return 1;
  return Math.round((b - a) / DAY_MS) + 1;
}

// The one sentence at the top.
export function headline(data, days) {
  const total = data?.totals || {};
  const users = Number(data?.activeUsers) || 0;
  return {
    amount: rupees(total.costInr),
    line: `spent on AI in ${days === 1 ? "1 day" : `${days} days`}`,
    detail: `${count(total.requests)} AI calls · ${count(users)} ${users === 1 ? "person" : "people"} used AI`,
  };
}

// Per plan: AI cost per paying user, scaled to a month, against the budget.
// "ok" under half the budget, "close" up to the budget, "over" above it.
export function planHealth(byTier, days) {
  return (Array.isArray(byTier) ? byTier : []).map((row) => {
    const budget = AI_BUDGET_PER_USER_INR[row.tier] ?? null;
    const payers = Number(row.payers) || 0;
    const perMonth = payers ? (Number(row.avgCostPerPayerInr) || 0) * (30 / Math.max(1, days)) : 0;
    let status = "none";
    if (payers && budget) status = perMonth > budget ? "over" : perMonth > budget / 2 ? "close" : "ok";
    return {
      tier: row.tier,
      label: row.tierLabel || row.tier,
      payers,
      perMonth,
      budget,
      status,
      sentence: !payers
        ? "No paying users on this plan yet."
        : `About ${rupees(perMonth)} a month per user. Budget: ${rupees(budget)}.`,
    };
  });
}

export const STATUS_TEXT = Object.freeze({
  ok: "Well within budget",
  close: "Getting close",
  over: "Over budget",
  none: "No users yet",
});

// Where the money goes: biggest first, with each feature's share.
export function moneyByFeature(byFeature, usdToInr = 90) {
  const rows = (Array.isArray(byFeature) ? byFeature : []).map((r) => ({
    key: r.feature,
    name: featureName(r.feature),
    inr: Number(r.costInr ?? (Number(r.costUsd) || 0) * usdToInr) || 0,
    calls: Number(r.requests) || 0,
    unpriced: Number(r.legacyRows) || 0,
  }));
  const total = rows.reduce((s, r) => s + r.inr, 0);
  return rows
    .map((r) => ({ ...r, share: total ? Math.round((r.inr / total) * 100) : 0 }))
    .sort((a, b) => b.inr - a.inr || b.calls - a.calls);
}

// Cost of one action, in rupees.
export function perAction(data) {
  const rate = Number(data?.usdToInr) || 90;
  return {
    coach: data?.coach?.operations ? rupees((Number(data.coach.avgCostUsd) || 0) * rate) : "—",
    coachCount: Number(data?.coach?.operations) || 0,
    screenshot: data?.extraction?.operations ? rupees((Number(data.extraction.avgCostUsd) || 0) * rate) : "—",
    screenshotCount: Number(data?.extraction?.operations) || 0,
  };
}

// Plain notes under the numbers. Only the ones that apply.
export function notes(data) {
  const out = [];
  const total = data?.totals || {};
  if (total.failures) {
    out.push(`${count(total.failures)} AI ${total.failures === 1 ? "call" : "calls"} failed. Users are not charged a question for those.`);
  }
  if (total.legacyRows) {
    out.push(`${count(total.legacyRows)} older ${total.legacyRows === 1 ? "call" : "calls"} from before 28 Nov ${total.legacyRows === 1 ? "has" : "have"} no saved price, so the total is a little low.`);
  }
  out.push("These amounts are worked out from what each AI call used. Google's bill can differ slightly.");
  return out;
}

// Users who cost far more than the rest (possible abuse): over 5x the
// median of the top list and over ₹10 in the period.
export function heavyUsers(topUsers, usdToInr = 90) {
  const list = (Array.isArray(topUsers) ? topUsers : []).map((u) => ({
    id: String(u.userId),
    who: u.email || String(u.userId),
    calls: Number(u.requests) || 0,
    inr: (Number(u.costUsd) || 0) * usdToInr,
  }));
  const sorted = list.map((u) => u.inr).sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  return list.map((u) => ({ ...u, unusual: u.inr > 10 && u.inr > median * 5 }));
}
