"use strict";

// What each setup rule earns the trader (no AI). For every setup, and every
// rule on it, add up the P&L of trades where the rule was followed and where
// it was skipped. Trades link to a setup by name and to a rule by its wording
// (both trimmed, case-insensitive), so a renamed setup or reworded rule starts
// from zero.

const MIN_TRADES = 5;

const key = (s) => String(s ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const round2 = (n) => Math.round(n * 100) / 100;

/**
 * @param {Array<{strategy?: string, setupRules?: Array<{label: string, followed: boolean}>, profit?: number}>} trades
 * @param {Array<{name: string, rules?: Array<{label: string}>}>} setups
 * @returns {Array<{name, trades, enough, rules?: Array<{label, followed: {trades, pnl}, skipped: {trades, pnl}}>}>}
 */
function computeRuleStats(trades, setups) {
  const bySetup = new Map();
  for (const t of trades || []) {
    // null would become 0 under Number(); a trade with no P&L is not counted.
    const profit = t?.profit == null || t.profit === "" ? NaN : Number(t.profit);
    if (!Number.isFinite(profit) || !Array.isArray(t?.setupRules) || t.setupRules.length === 0) continue;
    const k = key(t.strategy);
    if (!k) continue;
    if (!bySetup.has(k)) bySetup.set(k, []);
    bySetup.get(k).push({ profit, rules: t.setupRules });
  }

  return (setups || []).map((setup) => {
    const rows = bySetup.get(key(setup.name)) || [];
    if (rows.length < MIN_TRADES) return { name: setup.name, trades: rows.length, enough: false };

    const rules = (setup.rules || []).map((rule) => {
      const want = key(rule.label);
      const followed = { trades: 0, pnl: 0 };
      const skipped = { trades: 0, pnl: 0 };
      for (const row of rows) {
        const hit = row.rules.find((r) => key(r?.label) === want);
        if (!hit) continue;
        const side = hit.followed ? followed : skipped;
        side.trades += 1;
        side.pnl += row.profit;
      }
      followed.pnl = round2(followed.pnl);
      skipped.pnl = round2(skipped.pnl);
      return { label: rule.label, followed, skipped };
    });
    return { name: setup.name, trades: rows.length, enough: true, rules };
  });
}

module.exports = { MIN_TRADES, computeRuleStats, ruleKey: key };
