// What goes in the Patterns PDF, and on which page. Pure, for `node --test`.
//
// buildPatternsReport() turns the /analytics/patterns payload into a list of
// sections made of simple blocks (cards, chart, table, insight). Anything the
// trader has no data for is left out, never filled in. PatternsPdfPages.jsx
// draws the blocks; exportPatternsPdf.js measures them and calls packPages().

export const MARKETS = Object.freeze({
  forex: { label: "Forex", currency: "$", locale: "en-US" },
  indian: { label: "Indian market", currency: "₹", locale: "en-IN" },
});

const marketOf = (market) => MARKETS[market] || MARKETS.forex;

/** "+$2,306.16" / "-$822.61" */
export function money(value, market = "forex", decimals = 2) {
  const { currency, locale } = marketOf(market);
  const n = Number(value) || 0;
  const text = Math.abs(n).toLocaleString(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return `${n < 0 ? "-" : "+"}${currency}${text}`;
}

export const pnlTone = (value) => ((Number(value) || 0) < 0 ? "red" : "green");

/** One colour rule for a win rate, everywhere in the report. */
export function winRateTone(winRate) {
  const n = Number(winRate) || 0;
  if (n >= 45) return "green";
  return n >= 30 ? "amber" : "red";
}

export const confidenceTone = (level) => ({ High: "green", Medium: "amber" }[level] || "red");

// ── Blocks ───────────────────────────────────────────────────────────────────

const label = (text, tone) => ({ type: "label", text, tone });

// The server writes insight sentences with "$" for every market.
function insight(texts, tone, market) {
  const list = texts.filter(Boolean);
  if (!list.length) return null;
  const { currency } = marketOf(market);
  return {
    type: "insight",
    tone,
    title: list.length > 1 ? "Insights:" : "Insight:",
    text: list.join(" ").split("$").join(currency),
  };
}

function statsTable(firstColumn, rows, toName, market) {
  return {
    type: "table",
    kind: "stats",
    columns: [firstColumn, "Trades", "Win rate", "Confidence", "Net P&L"],
    rows: rows.map((row, i) => ({
      ...toName(row, i),
      trades: String(row.count),
      winRate: Number(row.winRate) || 0,
      winRateTone: winRateTone(row.winRate),
      confidence: row.confidence,
      amount: money(row.netPnl, market),
      amountTone: pnlTone(row.netPnl),
    })),
  };
}

function section(id, tone, title, subtitle, blocks) {
  const kept = blocks.filter(Boolean);
  return kept.length ? { id, tone, title, subtitle, blocks: kept } : null;
}

const has = (list) => Array.isArray(list) && list.length > 0;

// ── Sections ─────────────────────────────────────────────────────────────────

function summarySection(patterns, market) {
  const { topPositivePattern: positive, topNegativePattern: negative, bestDay } = patterns.summary || {};
  const strong = patterns.setupScore?.byRange?.find((r) => r.range === "80-100");
  const kpis = [
    positive && { label: "Top positive", tone: "green", row: positive, note: `${positive.description} · ${positive.winRate}% WR` },
    negative && { label: "Top risk pattern", tone: "red", row: negative, note: `${negative.description} · ${negative.winRate}% WR` },
    strong && { label: "Strong setups", tone: pnlTone(strong.netPnl), row: strong, note: `Score 80–100 · ${strong.count} trades` },
    // A day that loses money is not a "best" day.
    bestDay?.netPnl > 0 && { label: "Best trading day", tone: "amber", row: bestDay, note: `${bestDay.day} · ${bestDay.winRate}% WR` },
  ].filter(Boolean).map(({ row, ...kpi }) => ({ ...kpi, value: money(row.netPnl, market), valueTone: pnlTone(row.netPnl) }));

  const top = [
    positive && { title: "Top positive pattern", tone: "green", row: positive },
    negative && { title: "Top negative pattern", tone: "red", row: negative },
  ].filter(Boolean).map(({ row, ...card }) => ({
    ...card,
    confidence: row.confidence,
    trades: `${row.count} logged trades`,
    name: row.description,
    amount: money(row.netPnl, market),
    winRate: `${row.winRate}%`,
  }));

  return {
    id: "summary",
    plain: true,
    blocks: [
      { type: "header" },
      kpis.length ? { type: "kpis", items: kpis } : null,
      top.length ? { type: "top", items: top } : null,
    ].filter(Boolean),
  };
}

const LOSS_STEPS = [["after1Loss", "1 loss"], ["after2Losses", "2 losses"], ["after3Losses", "3 losses"], ["after4PlusLosses", "4+ losses"]];
const WIN_STEPS = [["after1Win", "1 win"], ["after2Wins", "2 wins"], ["after3Wins", "3 wins"], ["after4PlusWins", "4+ wins"]];

function streakSection(patterns, market) {
  const pick = (source, steps) => steps
    .filter(([key]) => source?.[key])
    .map(([key, name]) => ({ name: `After ${name}`, stats: source[key] }));
  const losses = pick(patterns.lossStreaks, LOSS_STEPS);
  const wins = pick(patterns.winStreaks, WIN_STEPS);
  if (!losses.length && !wins.length) return null;

  // Absent in results cached before the server sent it: then no base line.
  const base = Number.isFinite(patterns.winStreaks?.baseWinRate) ? patterns.winStreaks.baseWinRate : null;
  const cards = (items) => ({
    type: "streaks",
    items: items.map(({ name, stats }) => ({
      name,
      winRate: `${stats.winRate}%`,
      tone: winRateTone(stats.winRate),
      amount: money(stats.netPnl, market),
      amountTone: pnlTone(stats.netPnl),
      note: `${stats.count} trades · ${stats.confidence}`,
    })),
  });
  const chart = (title, items) => ({
    title,
    unit: "percent",
    base,
    bars: items.map(({ name, stats }) => ({ name, value: stats.winRate, text: `${stats.winRate}%`, tone: winRateTone(stats.winRate) })),
  });

  return section(
    "streaks", "red", "Consecutive Loss & Win Streak Patterns",
    base == null ? "How streaks affect your next trade" : `How streaks affect your next trade (base win rate: ${base}%)`,
    [
      {
        type: "bars",
        charts: [losses.length && chart("After consecutive losses", losses), wins.length && chart("After consecutive wins", wins)].filter(Boolean),
      },
      losses.length ? label("After consecutive losses", "red") : null,
      losses.length ? cards(losses) : null,
      wins.length ? label("After consecutive wins (overconfidence detection)", "green") : null,
      wins.length ? cards(wins) : null,
      insight([patterns.lossStreaks?.insight, patterns.winStreaks?.overconfidenceDetected && patterns.winStreaks.insight], "amber", market),
    ],
  );
}

function combinationSection({ combinations }, market) {
  if (!combinations) return null;
  const table = (rows) => statsTable("Combination", rows, (c) => ({ name: c.label }), market);
  const up = combinations.topPositive;
  const down = combinations.topNegative;
  if (!has(up) && !has(down)) return null;
  return section("combinations", "green", "Combination Patterns", "High-impact multi-factor patterns across your trades", [
    has(up) ? label("Most profitable", "green") : null,
    has(up) ? table(up) : null,
    has(down) ? label("Most dangerous", "red") : null,
    has(down) ? table(down) : null,
    insight([combinations.insight], "green", market),
  ]);
}

const EMOTION_TONE = { negative: "red", positive: "green" };
export const MAX_EMOTION_BARS = 12;

function emotionSection({ emotions }, market) {
  if (!has(emotions?.byTag)) return null;
  const biggest = [...emotions.byTag]
    .sort((a, b) => Math.abs(b.netPnl) - Math.abs(a.netPnl))
    .slice(0, MAX_EMOTION_BARS)
    .sort((a, b) => b.netPnl - a.netPnl);
  return section("emotions", "red", "Emotional Tag Patterns", "Impact of logged emotional states on net P&L", [
    {
      type: "hbars",
      note: emotions.byTag.length > biggest.length ? `${biggest.length} largest of ${emotions.byTag.length}` : null,
      bars: biggest.map((e) => ({ name: e.tag, value: e.netPnl, text: `${money(e.netPnl, market)} (${e.winRate}% WR)`, tone: pnlTone(e.netPnl) })),
    },
    statsTable("Emotional state", emotions.byTag, (e) => ({ name: e.tag, tag: `(${e.type})`, tagTone: EMOTION_TONE[e.type] || "muted" }), market),
    insight([emotions.insight], "red", market),
  ]);
}

function simpleSection(id, tone, title, subtitle, column, rows, toName, text, market) {
  if (!has(rows)) return null;
  return section(id, tone, title, subtitle, [statsTable(column, rows, toName, market), insight([text], tone, market)]);
}

function timingSection({ sessions, dayOfWeek }, market) {
  const bySession = sessions?.bySessions;
  const byDay = dayOfWeek?.byDay;
  if (!has(bySession) && !has(byDay)) return null;
  const { currency } = marketOf(market);
  const chart = (title, rows, toName) => ({
    title: `${title} (${currency})`,
    unit: "money",
    bars: rows.map((r) => ({ name: toName(r), value: r.netPnl, text: money(r.netPnl, market, 0), tone: pnlTone(r.netPnl) })),
  });
  return section("timing", "green", "Session & Day of Week Patterns", "Best & worst trading sessions and weekdays", [
    {
      type: "bars",
      charts: [
        has(bySession) && chart("Net P&L by session", bySession, (s) => s.session),
        has(byDay) && chart("Net P&L by day of week", byDay, (d) => d.day.slice(0, 3)),
      ].filter(Boolean),
    },
    has(bySession) ? label("Trading sessions", "green") : null,
    has(bySession) ? statsTable("Trading session", bySession, (s) => ({ name: s.session }), market) : null,
    has(byDay) ? label("Day of week", "green") : null,
    has(byDay) ? statsTable("Day", byDay, (d) => ({ name: d.day }), market) : null,
    insight([sessions?.insight, dayOfWeek?.insight], "green", market),
  ]);
}

function ruleSection({ ruleViolations }, market) {
  if (!has(ruleViolations?.byRule)) return null;
  return section("rules", "red", "Rule Violation Costs", "Broken rules & their price", [
    {
      type: "table",
      kind: "rules",
      columns: ["Broken rule", "Violations", "Avg cost", "Confidence", "Total cost"],
      rows: ruleViolations.byRule.map((r) => ({
        name: r.rule,
        trades: `${r.brokenCount}×`,
        average: `${money(r.avgCost, market)} / violation`,
        confidence: r.confidence,
        amount: money(r.totalCost, market),
        amountTone: pnlTone(r.totalCost),
      })),
    },
    insight([ruleViolations.insight], "red", market),
  ]);
}

function rankingSection({ rankings }, market) {
  const up = rankings?.top5Positive;
  const down = rankings?.top5Negative;
  if (!has(up) && !has(down)) return null;
  const table = (rows, tone) => statsTable("Pattern", rows, (p, i) => ({ name: p.description || p.name, rank: i + 1, rankTone: tone }), market);
  return section("rankings", "amber", "Pattern Rankings", "Ranked by statistical significance × P&L impact", [
    has(up) ? label(`Top ${up.length} positive patterns`, "green") : null,
    has(up) ? table(up, "green") : null,
    has(down) ? label(`Top ${down.length} negative patterns`, "red") : null,
    has(down) ? table(down, "red") : null,
  ]);
}

function interpretationSection(items) {
  const list = (items || []).filter(Boolean);
  if (!list.length) return null;
  return section("interpretation", "amber", "Pattern Interpretation", "What your data is telling you", [
    { type: "notes", items: list.map((item) => ({ ...item, tone: item.label === "Expected Improvement" ? "green" : "amber" })) },
  ]);
}

/**
 * @param {object} patterns        payload of GET /analytics/patterns
 * @param {object[]} interpretation buildPatternInterpretation(patterns, currency)
 * @returns {object[]} sections in print order; [] when there is nothing to print
 */
export function buildPatternsReport(patterns, { interpretation = [], market = "forex" } = {}) {
  if (!patterns || patterns.insufficient) return [];
  const { confidence, mood, setupScore } = patterns;
  return [
    summarySection(patterns, market),
    streakSection(patterns, market),
    combinationSection(patterns, market),
    emotionSection(patterns, market),
    simpleSection("confidence", "amber", "Confidence Patterns", "How your pre-trade confidence level scores", "Confidence level",
      confidence?.byRange, (r) => ({ name: r.label || `Confidence ${r.range}` }), confidence?.insight, market),
    simpleSection("mood", "green", "Mood Patterns", "Mood state vs performance", "Mood state",
      mood?.byMood, (m) => ({ name: `${m.label} mood (${m.mood}/5)` }), mood?.insight, market),
    timingSection(patterns, market),
    simpleSection("setupScore", "amber", "Setup Score Patterns", "Which setup quality pays you", "Setup quality",
      setupScore?.byRange, (r) => ({ name: r.label || `Setup score ${r.range}` }), setupScore?.insight, market),
    ruleSection(patterns, market),
    rankingSection(patterns, market),
    interpretationSection(interpretation),
    { id: "closing", plain: true, optional: true, blocks: [{ type: "closing" }] },
  ].filter(Boolean);
}

// ── Pages ────────────────────────────────────────────────────────────────────

/**
 * Put sections on pages in order, each one whole.
 * @param {number[]} heights section heights (px)
 * @returns {number[][]} section indexes per page
 */
export function packPages(heights, room, gap = 0) {
  const pages = [];
  let used = 0;
  heights.forEach((height, i) => {
    const page = pages[pages.length - 1];
    if (page && used + gap + height <= room) {
      page.push(i);
      used += gap + height;
    } else {
      pages.push([i]);
      used = height;
    }
  });
  return pages;
}

/**
 * Split a section that is taller than a page between two rows of its longest
 * table. What follows the table moves to the second part.
 * @param {number} excess        px over the page
 * @param {number[]} rowHeights  heights of that table's rows
 * @returns {object[]} two sections, or the same one when it cannot be split
 */
export function splitSection(target, excess, rowHeights) {
  const at = longestTable(target);
  if (at < 0 || excess <= 0) return [target];
  const table = target.blocks[at];
  let keep = table.rows.length;
  let freed = 0;
  while (keep > 1 && freed < excess) {
    keep -= 1;
    freed += rowHeights[keep] || 0;
  }
  if (keep === table.rows.length) return [target];
  const base = target.id.replace(/~\d+$/, "");
  const part = Number(target.id.match(/~(\d+)$/)?.[1] || 1);
  return [
    { ...target, blocks: [...target.blocks.slice(0, at), { ...table, rows: table.rows.slice(0, keep) }] },
    {
      ...target,
      id: `${base}~${part + 1}`,
      continued: true,
      blocks: [{ ...table, rows: table.rows.slice(keep) }, ...target.blocks.slice(at + 1)],
    },
  ];
}

/** Index of the block with the most rows, or -1. */
export function longestTable(target) {
  return target.blocks.reduce(
    (best, block, i) => (block.type === "table" && block.rows.length > (target.blocks[best]?.rows.length || 0) ? i : best),
    -1,
  );
}

// ── Chart scales ─────────────────────────────────────────────────────────────

/** Round tick values covering min..max (always including 0). */
export function niceTicks(min, max, count = 5) {
  const lo = Math.min(0, min);
  const hi = Math.max(0, max);
  const span = hi - lo || 1;
  const rough = span / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough - 1e-9);
  const ticks = [];
  for (let i = Math.floor(lo / step + 1e-9); i <= Math.ceil(hi / step - 1e-9); i += 1) ticks.push(Number((i * step).toPrecision(12)));
  return ticks.length > 1 ? ticks : [0, step];
}

export const shorten = (s, max) => (String(s).length > max ? `${String(s).slice(0, max - 1)}…` : String(s));

/** A bar name on at most two lines: "London-NY Overlap" → ["London-NY", "Overlap"]. */
export function twoLines(name, max = 12) {
  const words = String(name || "").split(" ");
  const first = words.shift();
  const rest = words.join(" ");
  return (rest ? [first, rest] : [first]).map((s) => shorten(s, max));
}
