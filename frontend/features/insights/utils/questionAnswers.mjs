// One plain sentence per question on the Insights page, built only from the
// trader's own analytics. Returns null when the data isn't there — the page
// then shows nothing rather than invented text.

const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const pct = (v) => `${Math.round(Number(v))}%`;

// Tags are stored lower-case with underscores ("revenge_trading").
export function readableTag(name) {
  const s = String(name || "").replace(/[_-]+/g, " ").trim();
  if (!s) return "";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function biggestLeak(psychologyCost) {
  const leak =
    psychologyCost?.topLeaks?.[0] ||
    psychologyCost?.behavioralDNA?.mostExpensiveMistake ||
    psychologyCost?.behavioralDNA?.mostExpensiveEmotion ||
    null;
  if (!leak) return null;
  const name = readableTag(leak.name || leak.type);
  const cost = num(leak.cost ?? leak.netPnL ?? leak.profit);
  if (!name) return null;
  return { name, cost, count: num(leak.count) };
}

// Each answer is { text, amount? }. `amount` is P&L shown by the page with the
// Money component, so the sentence itself never formats money.
export function questionAnswers(data) {
  const patterns = data?.patterns;
  const best = patterns?.insufficient ? null : patterns?.summary?.topPositivePattern;
  const risk = patterns?.insufficient ? null : patterns?.summary?.topNegativePattern;
  const dna = data?.tradingDNA;
  const identity = dna && !dna.insufficient ? dna.dnaSummary?.tradingIdentity : null;

  // What makes me money?
  let money = null;
  if (best?.description && num(best.winRate) !== null && num(best.count)) {
    money = { text: `You do best with ${best.description}: ${pct(best.winRate)} win rate over ${best.count} trades. Take more of these.` };
  } else if (identity) {
    money = { text: identity };
  }

  // What costs me money?
  let costs = null;
  const leak = biggestLeak(data?.psychologyCost);
  const watch = risk?.description && num(risk.winRate) !== null
    ? `Watch out for ${risk.description}: only ${pct(risk.winRate)} win rate.`
    : null;
  if (leak && leak.cost !== null && leak.cost < 0) {
    const times = leak.count ? ` across ${leak.count} ${leak.count === 1 ? "trade" : "trades"}` : "";
    // Framed as money the trader can keep, not just money lost: a fix feels
    // like a gain, which people act on more readily than a telling-off.
    costs = {
      text: `${leak.name} is your biggest leak${times}. It has cost you`,
      amount: leak.cost,
      after: ["Stop it, and that money stays yours.", watch].filter(Boolean).join(" "),
      watch,
    };
  } else if (watch) {
    costs = { text: watch, watch };
  }

  // What should I improve?
  let improve = null;
  const adherence = num(data?.psychology?.scoreBreakdown?.planAdherencePct);
  const sa = data?.selfAwareness;
  const tracked = num(sa?.trackedCount ?? sa?.totalTrackedTrades);
  const matched = num(sa?.matchCount);
  if (adherence !== null && adherence < 80) {
    improve = { text: `You followed your plan on ${pct(adherence)} of trades. Getting this up is your quickest win.` };
  } else if (sa && !sa.insufficient && tracked && matched !== null) {
    improve = { text: `Your own review matched how the trade really went ${matched} of ${tracked} times.${matched / tracked < 0.6 ? " Be honest in your reviews — it's how you'll spot mistakes." : ""}` };
  } else if (adherence !== null) {
    improve = { text: `You followed your plan on ${pct(adherence)} of trades. Keep it there.` };
  }

  return { money, costs, improve };
}

// Minimum trades before patterns, DNA and leaks mean anything.
export const MIN_TRADES = 5;

// The one thing to look at first. Too many cards at once and people act on
// none, so the page opens on a single focus:
//   start    — not enough trades yet: show progress to the first insights
//   leak     — the costliest habit (one big number: what it cost)
//   strength — no costly habit found: tell them what works, and to keep it
export function focusOf(data) {
  const have = num(data?.summary?.totalTrades) || 0;
  if (have < MIN_TRADES) return { kind: "start", have, need: MIN_TRADES };
  const leak = biggestLeak(data?.psychologyCost);
  if (leak && leak.cost !== null && leak.cost < 0) return { kind: "leak", ...leak };
  const best = data?.patterns?.insufficient ? null : data?.patterns?.summary?.topPositivePattern;
  if (best?.description && num(best.winRate) !== null) {
    return { kind: "strength", description: best.description, winRate: Math.round(Number(best.winRate)), count: num(best.count) };
  }
  return null;
}
