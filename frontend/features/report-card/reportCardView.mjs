// Text for the Monthly Report Card (Strategy PDF Section 3, Starter). Pure so
// it runs under `node --test`. `card` is GET /reports/report-card.

export function monthOptions(now = new Date(), count = 12) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const key = d.toISOString().slice(0, 7);
    const label = d.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
    out.push({ value: key, label: i === 0 ? `${label} (so far)` : label });
  }
  return out;
}

// Default: last month, unless it has no data yet in practice — the page
// decides; this is just the key.
export function previousMonth(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
}

export function reportCardView(card) {
  if (!card) return null;
  const change = card.mindScoreChange;
  return {
    title: `${card.monthLabel}${card.inProgress ? " · so far" : ""}`,
    headline: card.headline,
    emotionsCostPositive: !(card.emotionsCost > 0),
    stats: [
      {
        key: "mind",
        label: "Mind Score",
        value: card.mindScore === null || card.mindScore === undefined ? "—" : String(card.mindScore),
        sub: change === null || change === undefined ? null : change === 0 ? "same as last month" : `${change > 0 ? "▲" : "▼"} ${Math.abs(change)} vs last month`,
        tone: change > 0 ? "up" : change < 0 ? "down" : "flat",
      },
      {
        key: "discipline",
        label: "Discipline",
        value: card.disciplinePct === null || card.disciplinePct === undefined ? "—" : `${card.disciplinePct}%`,
        sub: card.disciplinePct === null || card.disciplinePct === undefined ? "tick your checklist to track this" : "checklist rules followed",
        // 70%+ green, 50–69% amber, under 50% red.
        tone: card.disciplinePct === null || card.disciplinePct === undefined
          ? "flat"
          : card.disciplinePct >= 70 ? "up" : card.disciplinePct >= 50 ? "mid" : "down",
      },
      {
        key: "trades",
        label: "Trades",
        value: String(card.trades || 0),
        sub: card.winRate === null || card.winRate === undefined ? null : `${card.winRate}% win rate`,
        tone: "flat",
      },
    ],
    footnote: card.topEmotion
      ? `Costliest emotion: ${card.topEmotion.tag} (${card.topEmotion.trades} trade${card.topEmotion.trades === 1 ? "" : "s"})`
      : null,
    insufficientText: card.insufficient
      ? "Log a few more trades this month for a fuller card."
      : null,
  };
}

export function reportCardFilename(card) {
  return `edgecipline-report-card-${card?.month || "month"}.png`;
}
