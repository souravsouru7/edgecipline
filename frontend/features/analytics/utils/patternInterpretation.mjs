// The words under "Pattern Interpretation". Shared by the Patterns page and
// its PDF, so both always say the same thing. Pure, for `node --test`.

function moneyText(value, prefix) {
  const v = parseFloat(value || 0);
  return `${v >= 0 ? "+" : "-"}${prefix}${Math.abs(v).toFixed(2)}`;
}

// Why a pattern of this kind shows up, keyed by the module that produced it.
// Previously one sentence covered every negative pattern, so a *mood* pattern
// was explained as "execution quality changes after a specific trigger, such as
// a loss streak or lower quality setup" — describing a mechanism that has
// nothing to do with mood.
const PATTERN_CAUSE = {
  mood: "Mood is recorded at entry, so this measures the state you were in when you committed — not how the result afterwards made you feel.",
  confidence: "Confidence is logged before the outcome is known, which makes this a filter you can apply at entry rather than a lesson learned afterwards.",
  emotion: "Emotional tags tend to cluster with particular setups and times of day, so this usually reflects a recurring context rather than isolated bad luck.",
  session: "The session is fixed before you enter, so this reflects that window's conditions — liquidity, spread, and your own routine at that hour.",
  dayOfWeek: "A day-of-week effect usually traces back to routine rather than the market: sleep, workload, or what happens before the session opens.",
  setupScore: "Setup score is your own pre-trade rating, so this shows how well that score actually predicts the outcome.",
  lossStreak: "This covers trades taken after consecutive losses, which is where sizing and patience slip most often.",
  combination: "Both conditions co-occur here, so treat it as a single signature rather than two rules that happen to overlap.",
};

export function buildPatternInterpretation(patterns, currency = "$") {
  if (!patterns || patterns.insufficient) return null;
  const negative = patterns.summary?.topNegativePattern;
  const positive = patterns.summary?.topPositivePattern;
  const pattern = negative || positive;
  if (!pattern) {
    return [{ label: "Pattern Summary", text: "Your pattern engine is comparing streaks, sessions, setup score, rules, and behavioral combinations." }];
  }

  const isRisk = Boolean(negative);
  const { description, winRate, count, netPnl, confidence, module } = pattern;
  const evidence = `${count} trades at ${winRate}% win rate, net ${moneyText(netPnl, currency)}`;

  // Severity from the actual size and how solid the sample is, rather than
  // labelling every negative pattern "High".
  const magnitude = Math.abs(Number(netPnl) || 0);
  const level = isRisk
    ? (magnitude >= 300 || confidence === "High") ? "High"
      : (magnitude >= 100 || confidence === "Medium") ? "Elevated"
      : "Worth watching"
    : "Positive";

  const cause = PATTERN_CAUSE[module]
    || (isRisk
      ? "This condition repeats across enough trades to be a process issue rather than variance."
      : "Several profitable trades share this condition, which is what makes it repeatable.");

  return [
    { label: "Pattern Summary", text: `${description} — ${evidence}.` },
    { label: "Why The Pattern Exists", text: cause },
    {
      label: "Risk Level",
      text: isRisk
        ? `${level}. ${evidence}, on a ${String(confidence).toLowerCase()}-confidence sample.`
        : `Positive. ${evidence}, on a ${String(confidence).toLowerCase()}-confidence sample — a condition to study and repeat carefully.`,
    },
    {
      label: "Action To Take",
      text: isRisk
        ? `Set a guardrail specifically for "${description}": either skip those entries or halve size, and log whether the next ${Math.max(5, count)} matching trades improve on ${winRate}%.`
        : `Tag the next ${Math.max(5, count)} trades that match "${description}" and check whether they hold ${winRate}%. Repeat it deliberately rather than by accident.`,
    },
    {
      label: "Expected Improvement",
      text: isRisk
        ? `Recovering even half of ${moneyText(netPnl, currency)} makes this the largest single change available to you right now.`
        : `More of your volume in the condition already producing ${moneyText(netPnl, currency)}.`,
    },
  ];
}
