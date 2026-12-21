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
  // No trades → no claim about money; say what's true instead.
  const noTrades = !card.trades;
  const headline = noTrades ? "No trades logged" : card.headline;
  // "Emotions cost you ₹8,400" → lead + amount, so the image can make the amount huge.
  const money = String(headline || "").match(/^(.*\S)\s+([₹$€£][\d,]+(?:\.\d+)?)$/);
  return {
    title: `${card.monthLabel}${card.inProgress ? " · so far" : ""}`,
    // Shareable image label: "NOVEMBER 2026", "DECEMBER 2026 · SO FAR".
    month: `${String(card.monthLabel || "").toUpperCase()}${card.inProgress ? " · SO FAR" : ""}`,
    headline,
    headlineLead: money ? money[1] : null,
    amount: money ? money[2] : null,
    emotion: card.topEmotion ? { tag: card.topEmotion.tag, trades: card.topEmotion.trades } : null,
    subline: noTrades ? "Log trades this month to see your card." : null,
    emotionsCostPositive: !noTrades && !(card.emotionsCost > 0),
    stats: [
      {
        key: "mind",
        label: "Mind Score",
        value: card.mindScore === null || card.mindScore === undefined ? "—" : String(card.mindScore),
        sub: change === null || change === undefined ? null : change === 0 ? "Same as last month" : `${change > 0 ? "▲" : "▼"} ${Math.abs(change)} vs last month`,
        tone: change > 0 ? "up" : change < 0 ? "down" : "flat",
      },
      {
        key: "discipline",
        label: "Discipline",
        value: card.disciplinePct === null || card.disciplinePct === undefined ? "—" : `${card.disciplinePct}%`,
        sub: card.disciplinePct === null || card.disciplinePct === undefined ? "Tick your checklist to track this" : "Checklist rules followed",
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
    ].map((s) => ({ ...s, empty: s.value === "—" })),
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
