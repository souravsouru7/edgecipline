// What the Coach Letter PDF prints. Pure, for `node --test`.
//
// The letter text is the coach's own, unchanged. The cards and the cost
// breakdown come from `stats` (GET /reports/coach-letter); a figure the server
// did not send is left out, never guessed.

const finite = (v) => typeof v === "number" && Number.isFinite(v);

function amount(value, currency) {
  return `${currency}${Math.abs(value).toLocaleString(currency === "₹" ? "en-IN" : "en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
const signed = (value, currency, plus = "+") => `${value < 0 ? "-" : plus}${amount(value, currency)}`;
const tone = (value) => (value < 0 ? "red" : "green");
const count = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function letterCards(stats) {
  if (!stats) return [];
  const c = stats.currency || "$";
  const activity = [
    finite(stats.trades) && count(stats.trades, "trade"),
    finite(stats.tradingDays) && count(stats.tradingDays, "day"),
  ].filter(Boolean).join(" · ");
  const winLoss = finite(stats.avgWin) && finite(stats.avgLoss) ? `${amount(stats.avgWin, c)} W / ${amount(stats.avgLoss, c)} L` : "";
  return [
    finite(stats.netPnL) && {
      label: "Net P&L", value: signed(stats.netPnL, c, ""), tone: tone(stats.netPnL),
      change: finite(stats.netPnLChange) ? { text: signed(stats.netPnLChange, c), tone: tone(stats.netPnLChange) } : null,
      note: finite(stats.netPnLChange) ? "vs last month" : "",
    },
    finite(stats.winRatePct) && {
      label: "Win rate", value: `${stats.winRatePct}%`, tone: finite(stats.winRateChange) ? tone(stats.winRateChange) : "plain",
      change: finite(stats.winRateChange) ? { text: `${stats.winRateChange < 0 ? "-" : "+"}${Math.abs(stats.winRateChange)} pp`, tone: tone(stats.winRateChange) } : null,
      note: finite(stats.winRateChange) ? "vs last month" : "",
    },
    finite(stats.profitFactor) && { label: "Profit factor", value: String(stats.profitFactor), tone: "plain", change: null, note: winLoss },
    finite(stats.planAdherencePct)
      ? { label: "Plan adherence", value: `${stats.planAdherencePct}%`, tone: "green", change: null, note: activity }
      : activity && { label: "Activity", value: String(stats.trades ?? stats.tradingDays), tone: "plain", change: null, note: activity },
  ].filter(Boolean);
}

/** The month's costliest habits as bars, or null. */
export function costBreakdown(stats) {
  const leaks = (stats?.leaks || []).filter((l) => finite(l.cost) && l.cost < 0);
  if (!leaks.length) return null;
  const c = stats.currency || "$";
  const total = finite(stats.emotionCost) && stats.emotionCost < 0 ? stats.emotionCost : null;
  // Bars are a share of the total emotion cost; a rule can cost more than that.
  const full = Math.max(Math.abs(total || 0), ...leaks.map((l) => Math.abs(l.cost)));
  return {
    total: total === null ? null : signed(total, c),
    rows: leaks.map((l) => ({
      name: l.name,
      trades: finite(l.trades) ? `(${count(l.trades, "trade")})` : "",
      share: Math.round((Math.abs(l.cost) / full) * 1000) / 10,
      amount: signed(l.cost, c),
      // Emotions red; broken rules and mistakes amber.
      tone: l.type && l.type !== "emotion" ? "amber" : "red",
    })),
  };
}

const near = (a, b) => finite(b) && Math.abs(a - Math.abs(b)) <= Math.max(0.5, Math.abs(b) * 0.005);

const TOKEN = /\d+ trades (?:across|over|in|on) \d+ (?:trading )?days|[-−]?[$₹]\d[\d,]*(?:\.\d+)?|\d+(?:\.\d+)?%(?: plan adherence)?|\d+\.\d+/g;

/**
 * Split a paragraph so its key figures can be coloured. Only figures that
 * match the month's stats, or are written as a loss, get a colour; the words
 * never change.
 * @returns {Array<{ text: string, tone?: "green" | "red" }>}
 */
export function highlight(text, stats) {
  const s = stats || {};
  const losses = [s.emotionCost, ...(s.leaks || []).map((l) => l.cost)];
  const toneOf = (token) => {
    if (/ trades /.test(token)) return "green";
    const value = Number(token.replace(/[^\d.]/g, ""));
    if (/^[-−]/.test(token)) return "red";
    if (/^[$₹]/.test(token)) {
      if (losses.some((l) => near(value, l))) return "red";
      if (s.netPnL > 0 && near(value, s.netPnL)) return "green";
      return s.netPnLChange > 0 && near(value, s.netPnLChange) ? "green" : null;
    }
    if (token.includes("%")) {
      if (near(value, s.planAdherencePct) && /plan adherence/.test(token)) return "green";
      return near(value, s.winRatePct) && !(s.winRateChange < 0) ? "green" : null;
    }
    return value === s.profitFactor && s.profitFactor > 1 ? "green" : null;
  };
  const out = [];
  let from = 0;
  for (const match of String(text).matchAll(TOKEN)) {
    const colour = toneOf(match[0]);
    if (!colour) continue;
    if (match.index > from) out.push({ text: text.slice(from, match.index) });
    out.push({ text: match[0], tone: colour });
    from = match.index + match[0].length;
  }
  if (from < text.length) out.push({ text: text.slice(from) });
  return out;
}

/** The letter card, top to bottom. */
export function letterBlocks({ greeting, letter = {}, stats }) {
  const costs = costBreakdown(stats);
  const par = (key) => (letter[key] ? { type: "text", parts: highlight(letter[key], stats) } : null);
  return [
    { type: "greeting", text: greeting },
    par("opening"),
    par("wins"),
    par("leaks"),
    costs && { type: "costs", ...costs },
    letter.focus ? { type: "goal", text: letter.focus } : null,
    par("closing"),
    { type: "sign" },
  ].filter(Boolean);
}

/**
 * Blocks per page: a long letter carries on to a second sheet between blocks.
 * @param {number[]} heights  block heights
 * @param {number} firstRoom  room on page 1, under the header and cards
 * @param {number} room       room on the next pages
 */
export function packLetter(heights, firstRoom, room, gap = 0) {
  const pages = [[]];
  let used = 0;
  heights.forEach((height, i) => {
    const page = pages[pages.length - 1];
    const next = used + (page.length ? gap : 0) + height;
    if (page.length && next > (pages.length === 1 ? firstRoom : room)) {
      pages.push([i]);
      used = height;
    } else {
      page.push(i);
      used = next;
    }
  });
  return pages;
}
