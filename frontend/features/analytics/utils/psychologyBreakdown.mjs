// Full psychology cost breakdown (Pro) and drill-down (Elite) from the
// analytics psychologyCost block. Pure, for `node --test`.
//
// Below Pro the server empties emotionalCosts / mistakeCosts / ruleViolations
// and sends tierLimits { level: "basic", upgradeTier: "pro" }; Pro gets the
// lists and tierLimits { hidden: ["drilldown"], upgradeTier: "elite" }; Elite
// gets everything (no tierLimits).

const TIER_LABELS = { free: "Free", starter: "Starter", pro: "Pro", elite: "Elite" };
const MAX_ROWS = 6;

function rows(list, nameKey, countKey = "count") {
  return (Array.isArray(list) ? list : [])
    .filter((c) => Number(c?.netPnL) < 0)
    .sort((a, b) => Number(a.netPnL) - Number(b.netPnL))
    .slice(0, MAX_ROWS)
    .map((c) => ({ name: c[nameKey] || c.name || "—", netPnL: Number(c.netPnL), count: c[countKey] ?? null, winRate: c.winRate ?? null }));
}

export function breakdownView(psychologyCost) {
  if (!psychologyCost || psychologyCost.insufficient) return { kind: "hidden" };
  const limits = psychologyCost.tierLimits || null;
  if (limits?.level === "basic") {
    return { kind: "locked", tierLabel: TIER_LABELS[limits.upgradeTier] || "Pro" };
  }
  const groups = [
    { key: "emotions", title: "Emotions", items: rows(psychologyCost.emotionalCosts, "tag") },
    { key: "mistakes", title: "Mistakes", items: rows(psychologyCost.mistakeCosts, "tag") },
    { key: "rules", title: "Broken rules", items: rows(psychologyCost.ruleViolations, "rule", "timesBroken") },
  ].filter((g) => g.items.length > 0);

  const dd = psychologyCost.drilldown;
  const drilldown = dd
    ? [...(dd.emotions || []), ...(dd.mistakes || []), ...(dd.rules || [])]
      .filter((c) => Array.isArray(c?.trades) && c.trades.length > 0)
      .sort((a, b) => Number(a.netPnL) - Number(b.netPnL))
      .slice(0, 5)
    : null;
  const drilldownLocked = !dd && Array.isArray(limits?.hidden) && limits.hidden.includes("drilldown");

  return {
    kind: "ready",
    groups,
    drilldown,
    drilldownLock: drilldownLocked ? TIER_LABELS[limits.upgradeTier] || "Elite" : null,
  };
}
