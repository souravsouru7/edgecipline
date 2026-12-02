// What a lock shows behind its blur: a real number from the trader's own data,
// never a sample. Pure, so it runs under `node --test`.
//
// Free and Starter already receive `psychologyCost.topLeaks` (name, cost,
// count) and the trade's own P&L, so blurring those gives away nothing the
// server meant to keep. Every builder returns null when the data is missing,
// and the lock then shows no preview at all.

import { causeLabel, signedMoney } from "../../analytics/utils/withoutMistakes.mjs";

// The most expensive leak, if it really cost money.
export function topLeak(topLeaks) {
  const leak = Array.isArray(topLeaks) ? topLeaks[0] : null;
  const cost = Number(leak?.cost);
  if (!leak?.name || !Number.isFinite(cost) || cost >= 0) return null;
  const trades = Math.max(0, Math.round(Number(leak.count) || 0));
  const type = leak.type === "ruleViolation" ? "rule" : leak.type;
  return { name: String(leak.name), label: causeLabel({ type, name: leak.name }), cost, trades };
}

function tradesText(n) {
  return n > 0 ? ` over ${n} trade${n === 1 ? "" : "s"}` : "";
}

function capitalise(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// "P&L without mistakes" lock: the top leak's real cost.
export function withoutMistakesInsight(topLeaks, prefix = "$") {
  const leak = topLeak(topLeaks);
  if (!leak) return null;
  return {
    title: `See your P&L without ${leak.label}`,
    text: "Pro shows how much better your P&L would be without them.",
    preview: `${capitalise(leak.label)} cost you ${signedMoney(leak.cost, prefix)}${tradesText(leak.trades)}.`,
  };
}

// Pre-market plan lock: today's warning built from the top leak.
export function premarketInsight(topLeaks, prefix = "$") {
  const leak = topLeak(topLeaks);
  if (!leak) return null;
  return {
    headline: `Today: watch out for ${leak.label}.`,
    bullets: [`They cost you ${signedMoney(leak.cost, prefix)}${tradesText(leak.trades)}.`],
  };
}

// Loss debrief lock: the loss itself goes in the title.
export function lossDebriefTitle(profit, prefix = "$") {
  const p = Number(profit);
  if (!Number.isFinite(p) || p >= 0) return "Why this loss happened";
  return `Why you lost ${signedMoney(p, prefix).replace("−", "")}`;
}
