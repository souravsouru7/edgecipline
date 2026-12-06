// Rows for the Session Performance card. Pure, no React.
//
// "Best" only when a session made money, "worst" only when one lost, and
// "highest win rate" only once a session has enough trades to mean anything.
// With a single session there is nothing to compare, so it shows that session
// as it is (a loss stays red) plus a hint. Rows that don't apply are left out.

export const MIN_WR_TRADES = 3;

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const tone = (profit) => (profit > 0 ? "profit" : profit < 0 ? "loss" : "neutral");

const tradesLine = (s) => {
  const t = num(s?.trades) ?? num(s?.total) ?? 0;
  const wr = num(s?.winRate) ?? 0;
  return `${t} trade${t === 1 ? "" : "s"} · ${Math.round(wr)}% win rate`;
};

/**
 * @param {object|null} time  timeAnalysis from the analytics API
 * @returns {{ rows: Array<{key:string,label:string,value:number,kind:"money"|"percent",tone:string,sub:string}>, notes: string[] }}
 */
export function sessionCardRows(time) {
  const rows = [];
  const notes = [];
  if (!time) return { rows, notes };

  const sessions = Object.entries(time.bySession || {}).filter(
    ([name, s]) => name !== "Unspecified" && (num(s?.total) ?? 0) > 0
  );
  const count = sessions.length || (time.bestSession || time.worstSession ? 1 : 0);
  if (count === 0) return { rows, notes };

  const best = time.bestSession;
  const bestProfit = num(best?.profit);

  if (count === 1) {
    // Some APIs only fill "best" for a winning session; use whichever is set.
    const only = best || time.worstSession;
    const onlyProfit = num(only?.profit);
    if (only && onlyProfit !== null) {
      rows.push({ key: "only", label: only.name, value: onlyProfit, kind: "money", tone: tone(onlyProfit), sub: tradesLine(only) });
    }
    notes.push("Trade in another session to compare.");
  } else {
    if (best && bestProfit !== null && bestProfit > 0) {
      rows.push({ key: "best", label: "Best session", value: bestProfit, kind: "money", tone: "profit", sub: `${best.name} · ${tradesLine(best)}` });
    }
    const worst = time.worstSession;
    const worstProfit = num(worst?.profit);
    if (worst && worstProfit !== null && worstProfit < 0) {
      rows.push({ key: "worst", label: "Worst session", value: worstProfit, kind: "money", tone: "loss", sub: `${worst.name} · ${tradesLine(worst)}` });
    }
  }

  const wr = time.bestSessionWR;
  if (wr && (num(wr.trades) ?? 0) >= MIN_WR_TRADES) {
    rows.push({ key: "wr", label: "Highest win rate", value: num(wr.winRate) ?? 0, kind: "percent", tone: "neutral", sub: `${wr.name} · ${wr.trades} trades` });
  } else {
    notes.push(`Win rate shows after ${MIN_WR_TRADES} trades in a session.`);
  }

  return { rows, notes };
}
