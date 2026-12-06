"use strict";

// What the AI Coach reads about a trader (COACH_CONTEXT_MODE=compact):
//   1. A summary of ALL their trades, worked out in code from the analytics
//      snapshot (win rate, average win/loss, leaks with their cost, best and
//      worst session / setup / instrument, emotion, mistake and rule costs,
//      streaks), written as short plain lines.
//   2. Up to 10 trades picked for the question (instrument, setup, session,
//      emotion, mistake, rule, date, or biggest wins/losses), else the last
//      5, as one-line rows with a single header.
// Plain lines instead of JSON: the field names were a large share of the
// tokens. Everything here is pure so the benchmark runs the same code.

const MAX_MATCHED_TRADES = 10;
const DEFAULT_TRADES = 5;
const POOL_SIZE = 300;

const round2 = (n) => Math.round(Number(n) * 100) / 100;
const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : null);

function money(value, symbol = "$") {
  const n = num(value);
  if (n === null) return "?";
  const sign = n < 0 ? "-" : "+";
  return `${sign}${symbol}${Math.abs(round2(n)).toFixed(2)}`;
}

function dayOf(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

// ── trade pool ──────────────────────────────────────────────────────────────

// One trade as the coach needs it. Stored in the cached context (up to
// POOL_SIZE), so keep it small.
function poolTrade(trade) {
  return {
    d: dayOf(trade.effectiveTradeDate || trade.tradeDate || trade.createdAt),
    p: trade.pair || "",
    s: trade.type || "",
    pl: num(trade.profit),
    se: trade.session || "",
    st: trade.strategy || "",
    sc: num(trade.setupScore),
    m: num(trade.mood),
    t: Array.isArray(trade.emotionalTags) ? trade.emotionalTags.slice(0, 4).map(String) : [],
    mi: trade.mistakeTag || "",
    br: Array.isArray(trade.setupRules)
      ? trade.setupRules.filter((r) => r && r.followed === false).map((r) => r.label).filter(Boolean).slice(0, 4)
      : [],
    q: trade.tradeQuality || "",
  };
}

// Same, from the short trade shape (coachContextService.shortTrade, the
// benchmark fixtures).
function poolTradeFromShort(t) {
  return {
    d: dayOf(t.date),
    p: t.pair || "",
    s: t.type || "",
    pl: num(t.profit),
    se: t.session || "",
    st: t.strategy || "",
    sc: num(t.setupScore),
    m: num(t.mood),
    t: Array.isArray(t.tags) ? t.tags.slice(0, 4).map(String) : [],
    mi: t.mistake || "",
    br: Array.isArray(t.brokeRules) ? t.brokeRules.slice(0, 4) : [],
    q: t.quality || "",
  };
}

const TRADE_HEADER = "date | instrument side | P&L | session | setup | setup score | mood 1-5 | emotions | mistake | rules broken | quality";

function tradeRow(t, symbol) {
  return [
    t.d || "?",
    `${t.p} ${t.s}`.trim(),
    money(t.pl, symbol),
    t.se || "-",
    t.st || "-",
    t.sc ?? "-",
    t.m ?? "-",
    t.t?.length ? t.t.join(", ") : "-",
    t.mi || "-",
    // Long rule names were the widest part of a row.
    t.br?.length ? t.br.slice(0, 2).map((r) => (r.length > 32 ? `${r.slice(0, 30)}…` : r)).join(", ") : "-",
    t.q || "-",
  ].join(" | ");
}

// ── summary ─────────────────────────────────────────────────────────────────

function rollUp(trades, key) {
  const groups = new Map();
  for (const t of trades) {
    const name = t[key];
    if (!name || t.pl === null) continue;
    const g = groups.get(name) || { name, trades: 0, wins: 0, netPnL: 0 };
    g.trades += 1;
    if (t.pl > 0) g.wins += 1;
    g.netPnL += t.pl;
    groups.set(name, g);
  }
  return [...groups.values()].map((g) => ({
    ...g,
    winRate: round2((g.wins / g.trades) * 100),
    netPnL: round2(g.netPnL),
  }));
}

const group = (g) => (g && g.name ? {
  name: g.name,
  trades: num(g.trades ?? g.count),
  winRate: num(g.winRate),
  netPnL: num(g.netPnL),
} : null);

// Best and worst by net P&L, needing at least 2 trades to count.
function bestWorst(list) {
  const eligible = (list || []).filter((g) => g && (g.trades || 0) >= 2);
  if (eligible.length < 2) return { best: null, worst: null };
  const sorted = [...eligible].sort((a, b) => b.netPnL - a.netPnL);
  return { best: sorted[0], worst: sorted[sorted.length - 1] };
}

// Current run of wins or losses, newest first.
function currentRun(pool) {
  let kind = null;
  let count = 0;
  for (const t of pool) {
    if (t.pl === null || t.pl === 0) continue;
    const k = t.pl > 0 ? "win" : "loss";
    if (!kind) kind = k;
    if (k !== kind) break;
    count += 1;
  }
  return kind ? { kind, count } : null;
}

// Normalised summary input from the analytics snapshot of ALL trades
// (analyticsSnapshotService.getSnapshot) plus the trade pool.
function summaryFromSnapshot(snapshot, pool = []) {
  const s = snapshot || {};
  const perf = s.performance || s.basicStats || {};
  const dna = s.tradingDNA || {};
  const cost = s.psychologyCost || {};
  const sessions = (dna.sessionDNA?.all || []).map(group).filter(Boolean);
  const emotions = (cost.emotionalCosts || []).map((e) => ({ name: e.tag, trades: num(e.count), winRate: num(e.winRate), netPnL: num(e.netPnL) }));
  return {
    totalTrades: num(perf.totalTrades),
    winRate: num(perf.winRate),
    netPnL: num(perf.netPnL),
    avgWin: num(perf.avgWin),
    avgLoss: num(perf.avgLoss),
    profitFactor: num(perf.profitFactor),
    avgSetupScore: num(perf.avgSetupScore),
    maxWinStreak: num(perf.maxWinStreak),
    maxLossStreak: num(perf.maxLossStreak),
    bestTrade: perf.bestTrade ? { pair: perf.bestTrade.pair, profit: num(perf.bestTrade.profit) } : null,
    worstTrade: perf.worstTrade ? { pair: perf.worstTrade.pair, profit: num(perf.worstTrade.profit) } : null,
    sessions: { best: group(dna.sessionDNA?.best), worst: group(dna.sessionDNA?.worst) },
    allSessions: sessions,
    instruments: { best: group(dna.instrumentDNA?.best), worst: group(dna.instrumentDNA?.worst) },
    days: { best: group(dna.dayDNA?.best), worst: group(dna.dayDNA?.worst) },
    // The snapshot has no per-setup numbers; the pool does.
    setups: bestWorst(rollUp(pool, "st")),
    leaks: (cost.topLeaks || []).slice(0, 3).map((l) => ({ type: l.type, name: l.name, cost: num(l.cost), trades: num(l.count) })),
    emotions,
    mistakes: (cost.mistakeCosts || []).map((m) => ({ name: m.tag || m.name, trades: num(m.count), netPnL: num(m.netPnL) })),
    rules: (s.discipline?.ruleCostAnalytics?.topByCost || []).slice(0, 3).map((r) => ({
      name: r.label, broken: num(r.timesBroken), cost: num(r.costOfBreaking), winRateBroken: num(r.winRateBroken),
    })),
    afterTwoLosses: s.patterns?.lossStreaks?.after2Losses?.count
      ? { trades: num(s.patterns.lossStreaks.after2Losses.count), winRate: num(s.patterns.lossStreaks.after2Losses.winRate) }
      : null,
    discipline: s.discipline?.overview
      ? { score: num(s.discipline.overview.currentScore), trend: s.discipline.overview.trend || null }
      : null,
    psychologyScore: num(cost.psychologyCostScore),
    identity: dna.dnaSummary?.tradingIdentity || null,
    currentRun: currentRun(pool),
  };
}

// Same shape from a short analytics block + trades (benchmark fixtures,
// or when no snapshot is available).
function summaryFromTrades(analytics = {}, pool = []) {
  const emotions = [];
  const byTag = new Map();
  for (const t of pool) for (const tag of t.t || []) {
    if (t.pl === null) continue;
    const g = byTag.get(tag) || { name: tag, trades: 0, wins: 0, netPnL: 0 };
    g.trades += 1; if (t.pl > 0) g.wins += 1; g.netPnL += t.pl;
    byTag.set(tag, g);
  }
  for (const g of byTag.values()) emotions.push({ ...g, winRate: round2((g.wins / g.trades) * 100), netPnL: round2(g.netPnL) });
  const wins = pool.filter((t) => t.pl > 0);
  const losses = pool.filter((t) => t.pl < 0);
  const sessions = rollUp(pool, "se");
  const rulesBroken = new Map();
  for (const t of pool) for (const r of t.br || []) {
    const g = rulesBroken.get(r) || { name: r, broken: 0, cost: 0 };
    g.broken += 1; if (t.pl < 0) g.cost += -t.pl;
    rulesBroken.set(r, g);
  }
  return {
    totalTrades: num(analytics.totalTrades) ?? pool.length,
    winRate: num(analytics.winRate),
    netPnL: num(analytics.netPnL),
    avgWin: wins.length ? round2(wins.reduce((s, t) => s + t.pl, 0) / wins.length) : null,
    avgLoss: losses.length ? round2(-losses.reduce((s, t) => s + t.pl, 0) / losses.length) : null,
    avgSetupScore: num(analytics.avgSetupScore),
    sessions: bestWorst(sessions),
    allSessions: sessions,
    instruments: bestWorst(rollUp(pool, "p")),
    setups: bestWorst(rollUp(pool, "st")),
    leaks: analytics.psychologyCost?.biggestLeak ? [{ name: analytics.psychologyCost.biggestLeak.name, cost: num(analytics.psychologyCost.biggestLeak.cost) }] : [],
    emotions,
    mistakes: rollUp(pool, "mi").map((m) => ({ name: m.name, trades: m.trades, netPnL: m.netPnL })),
    rules: [...rulesBroken.values()].sort((a, b) => b.cost - a.cost).slice(0, 3).map((r) => ({ ...r, cost: round2(r.cost) })),
    psychologyScore: num(analytics.psychology?.score),
    planAdherencePct: num(analytics.psychology?.planAdherencePct),
    identity: analytics.tradingDNA?.identity || null,
    currentRun: currentRun(pool),
  };
}

const g = (x, symbol) => (x ? `${x.name} (${x.trades} trades, ${x.winRate}% win rate, ${money(x.netPnL, symbol)})` : null);

// The summary as short plain lines. Lines with no data are left out.
function renderSummary(sum, { symbol = "$", streak = null } = {}) {
  if (!sum) return "";
  const lines = [];
  const head = [
    sum.totalTrades != null && `${sum.totalTrades} trades`,
    sum.winRate != null && `win rate ${sum.winRate}%`,
    sum.netPnL != null && `net P&L ${money(sum.netPnL, symbol)}`,
    sum.avgWin != null && `average win ${money(sum.avgWin, symbol)}`,
    sum.avgLoss != null && `average loss ${money(-Math.abs(sum.avgLoss), symbol)}`,
    sum.profitFactor != null && `profit factor ${sum.profitFactor}`,
    sum.avgSetupScore != null && `average setup score ${sum.avgSetupScore}`,
  ].filter(Boolean);
  if (head.length) lines.push(`All trades: ${head.join(", ")}.`);
  if (sum.bestTrade || sum.worstTrade) {
    lines.push(`Best trade ${sum.bestTrade ? `${sum.bestTrade.pair} ${money(sum.bestTrade.profit, symbol)}` : "?"}; worst ${sum.worstTrade ? `${sum.worstTrade.pair} ${money(sum.worstTrade.profit, symbol)}` : "?"}.`);
  }
  const pair = (label, bw) => {
    if (!bw?.best && !bw?.worst) return;
    lines.push(`${label}: best ${g(bw.best, symbol) || "?"}; worst ${g(bw.worst, symbol) || "?"}.`);
  };
  // Every session when there are a few (answers "is London better than
  // Asia?"), else just the best and worst.
  if ((sum.allSessions || []).length > 2) {
    lines.push(`Sessions: ${sum.allSessions.map((x) => `${x.name} ${x.trades} trades ${x.winRate}% win ${money(x.netPnL, symbol)}`).join("; ")}.`);
  } else {
    pair("Session", sum.sessions);
  }
  pair("Setup", sum.setups);
  pair("Instrument", sum.instruments);
  pair("Day", sum.days);
  if (sum.leaks?.length) {
    lines.push(`Top leaks: ${sum.leaks.map((l) => `${l.name}${l.type ? ` (${l.type})` : ""} ${money(l.cost, symbol)}${l.trades ? ` over ${l.trades} trades` : ""}`).join("; ")}.`);
  }
  // Emotions already listed as leaks are not repeated.
  const leakNames = new Set((sum.leaks || []).map((l) => String(l.name).toLowerCase()));
  const emotions = [...(sum.emotions || [])].filter((e) => e.netPnL != null).sort((a, b) => a.netPnL - b.netPnL);
  if (emotions.length) {
    const shown = [...emotions.slice(0, 4), ...emotions.slice(-1)]
      .filter((e, i, arr) => arr.indexOf(e) === i)
      .filter((e) => e.netPnL > 0 || !leakNames.has(String(e.name).toLowerCase()));
    lines.push(`Emotion costs: ${shown.map((e) => `${e.name} ${money(e.netPnL, symbol)} (${e.trades} trades, ${e.winRate}% win)`).join("; ")}.`);
  }
  const mistakes = [...(sum.mistakes || [])].filter((m) => m.name && m.netPnL != null).sort((a, b) => a.netPnL - b.netPnL).slice(0, 3);
  if (mistakes.length) lines.push(`Mistake costs: ${mistakes.map((m) => `${m.name} ${money(m.netPnL, symbol)} (${m.trades} trades)`).join("; ")}.`);
  if (sum.rules?.length) {
    lines.push(`Costliest rules to break: ${sum.rules.map((r) => `"${r.name}" broken ${r.broken}x, cost ${money(-Math.abs(r.cost), symbol)}`).join("; ")}.`);
  }
  if (sum.afterTwoLosses) lines.push(`After 2 losses in a row: ${sum.afterTwoLosses.winRate}% win rate (${sum.afterTwoLosses.trades} trades).`);
  const streaks = [
    sum.currentRun && `current run ${sum.currentRun.count} ${sum.currentRun.kind}${sum.currentRun.count === 1 ? "" : sum.currentRun.kind === "loss" ? "es" : "s"}`,
    sum.maxWinStreak != null && `longest win run ${sum.maxWinStreak}`,
    sum.maxLossStreak != null && `longest loss run ${sum.maxLossStreak}`,
    streak?.journal?.current != null && `journal streak ${streak.journal.current} days`,
    streak?.checklist?.current != null && `checklist streak ${streak.checklist.current}`,
    streak?.rule?.current != null && `rule streak ${streak.rule.current}`,
  ].filter(Boolean);
  if (streaks.length) lines.push(`Streaks: ${streaks.join(", ")}.`);
  const mind = [
    sum.psychologyScore != null && `psychology score ${sum.psychologyScore}`,
    sum.planAdherencePct != null && `plan followed on ${sum.planAdherencePct}% of trades`,
    sum.discipline?.score != null && `discipline score ${sum.discipline.score}${sum.discipline.trend ? ` (${sum.discipline.trend})` : ""}`,
  ].filter(Boolean);
  if (mind.length) lines.push(`Mindset: ${mind.join(", ")}.`);
  if (sum.identity) lines.push(`Trading identity: ${String(sum.identity).slice(0, 220)}`);
  return lines.join("\n");
}

// ── picking trades for a question ───────────────────────────────────────────

const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");

const INSTRUMENT_ALIASES = {
  gold: "xauusd", silver: "xagusd", nasdaq: "nas100", nas: "nas100", dow: "us30", "s&p": "spx500",
  oil: "usoil", bitcoin: "btcusd", btc: "btcusd", fiber: "eurusd", cable: "gbpusd",
};
const SESSION_WORDS = [
  [/\blondon\b/i, "london"], [/\bnew york\b|\bny\b/i, "newyork"], [/\basia\b|\basian\b|\btokyo\b/i, "asia"],
  [/\boverlap\b/i, "overlap"], [/\bsydney\b/i, "sydney"],
];
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function words(q) {
  return String(q || "").toLowerCase().match(/[a-z0-9&]+/g) || [];
}

// Dates the question names: today, yesterday, a weekday (its latest date in
// the pool), this/last week, "3 dec", "dec 3" or 2026-12-03.
function dateFilter(question, pool, now) {
  const q = String(question || "").toLowerCase();
  const today = dayOf(now);
  const shift = (days) => dayOf(new Date(new Date(`${today}T00:00:00Z`).getTime() + days * 864e5));
  const days = new Set();
  let range = null;
  if (/\btoday\b/.test(q)) days.add(today);
  if (/\byesterday\b/.test(q)) days.add(shift(-1));
  for (const [i, name] of WEEKDAYS.entries()) {
    if (!new RegExp(`\\b${name}s?\\b`).test(q)) continue;
    const match = pool.find((t) => t.d && new Date(`${t.d}T00:00:00Z`).getUTCDay() === i);
    if (match) days.add(match.d);
  }
  const iso = q.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) days.add(iso[1]);
  const dm = q.match(/\b(\d{1,2})\s*(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*\b/) || null;
  const md = q.match(/\b([a-z]{3})[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?\b/) || null;
  for (const [day, mon] of [dm && [dm[1], dm[2]], md && [md[2], md[1]]].filter(Boolean)) {
    const mi = MONTHS.indexOf(mon);
    if (mi < 0) continue;
    const hit = pool.find((t) => t.d && Number(t.d.slice(5, 7)) === mi + 1 && Number(t.d.slice(8, 10)) === Number(day));
    if (hit) days.add(hit.d);
  }
  if (/\bthis week\b/.test(q)) range = [shift(-6), today];
  if (/\blast week\b/.test(q)) range = [shift(-13), shift(-7)];
  if (!days.size && !range) return null;
  return (t) => Boolean(t.d) && (days.has(t.d) || (range && t.d >= range[0] && t.d <= range[1]));
}

// Up to 10 trades for the question, newest first, plus a label saying why.
function selectTrades(pool, question, { now = new Date() } = {}) {
  const list = Array.isArray(pool) ? pool : [];
  const q = String(question || "");
  const qn = norm(q);
  const ws = words(q);
  const filters = [];
  const labels = [];

  // Instruments: names in the pool ("EURUSD.x" matches "eurusd") + aliases.
  const instruments = new Set();
  for (const t of list) {
    const base = norm(t.p).replace(/x$/, "");
    if (base.length >= 3 && qn.includes(base)) instruments.add(base);
  }
  for (const w of ws) if (INSTRUMENT_ALIASES[w]) instruments.add(INSTRUMENT_ALIASES[w]);
  if (instruments.size) {
    filters.push((t) => [...instruments].some((i) => norm(t.p).startsWith(i)));
    labels.push([...instruments].join("/").toUpperCase());
  }

  const fieldMatch = (field, min = 3) => {
    const names = new Set();
    for (const t of list) {
      for (const v of [].concat(t[field] || [])) {
        const n = norm(v);
        if (n.length >= min && qn.includes(n)) names.add(n);
      }
    }
    return names;
  };

  const setups = fieldMatch("st", 4);
  if (setups.size) { filters.push((t) => setups.has(norm(t.st))); labels.push(`setup ${[...setups].join("/")}`); }

  const sessions = SESSION_WORDS.filter(([re]) => re.test(q)).map(([, key]) => key);
  if (sessions.length) {
    filters.push((t) => sessions.some((s) => norm(t.se).includes(s)));
    labels.push(`session ${sessions.join("/")}`);
  }

  const emotions = fieldMatch("t", 3);
  if (/\brevenge\b/i.test(q)) emotions.add("revenge");
  if (emotions.size) {
    filters.push((t) => (t.t || []).some((tag) => [...emotions].some((e) => norm(tag).includes(e))) || [...emotions].some((e) => norm(t.mi).includes(e)));
    labels.push(`emotion ${[...emotions].join("/")}`);
  }

  const mistakes = fieldMatch("mi", 4);
  const rules = fieldMatch("br", 4);
  if (mistakes.size || rules.size) {
    filters.push((t) => mistakes.has(norm(t.mi)) || (t.br || []).some((r) => rules.has(norm(r))));
    labels.push("mistake/rule");
  }

  const byDate = dateFilter(q, list, now);
  if (byDate) { filters.push(byDate); labels.push("date"); }

  const wantsLosses = /\b(los(s|ses|ing|t|e)|red|drawdown|worst)\b/i.test(q);
  const wantsWins = /\b(win(s|ning)?|won|best|profit(s|able)?|green)\b/i.test(q) && !wantsLosses;
  // "Is London better than Asia?", "worst pair": the summary already has
  // those numbers, so only the last few trades go with it.
  const comparing = /\b(better|worse|vs\.?|versus|compare|compared)\b/i.test(q) && labels.length === 1;
  const aboutTrades = /\b(trades?|loss(es)?|losing|wins?|entries|positions?)\b/i.test(q);
  if (comparing) {
    return { label: "Your last trades", trades: list.slice(0, DEFAULT_TRADES), matched: false };
  }

  let picked = [];
  let label = "";
  if (filters.length) {
    picked = list.filter((t) => filters.every((f) => f(t)));
    if (!picked.length) picked = list.filter((t) => filters.some((f) => f(t)));
    label = `Trades matching your question (${labels.join(", ")})`;
  } else if (/\b(biggest|largest|worst|best)\b/i.test(q) && aboutTrades && (wantsLosses || wantsWins)) {
    picked = [...list].filter((t) => t.pl !== null).sort((a, b) => (wantsLosses ? a.pl - b.pl : b.pl - a.pl)).slice(0, MAX_MATCHED_TRADES);
    label = wantsLosses ? "Your biggest losing trades" : "Your biggest winning trades";
  } else if (/\b(los(s|ses|ing|t|e))\b/i.test(q)) {
    picked = list.filter((t) => t.pl !== null && t.pl < 0);
    label = "Your most recent losing trades";
  }
  if (picked.length && filters.length && (wantsLosses || wantsWins)) {
    const narrowed = picked.filter((t) => (wantsLosses ? t.pl < 0 : t.pl > 0));
    if (narrowed.length) picked = narrowed;
  }
  if (!picked.length) {
    return { label: "Your last trades", trades: list.slice(0, DEFAULT_TRADES), matched: false };
  }
  return { label, trades: picked.slice(0, MAX_MATCHED_TRADES), matched: true, total: picked.length };
}

function renderTrades(selection, { symbol = "$" } = {}) {
  if (!selection?.trades?.length) return "No trades logged yet.";
  const more = selection.total > selection.trades.length ? `, newest ${selection.trades.length} of ${selection.total}` : "";
  return [`${selection.label}${more}:`, TRADE_HEADER, ...selection.trades.map((t) => tradeRow(t, symbol))].join("\n");
}

module.exports = {
  DEFAULT_TRADES,
  MAX_MATCHED_TRADES,
  POOL_SIZE,
  TRADE_HEADER,
  money,
  poolTrade,
  poolTradeFromShort,
  renderSummary,
  renderTrades,
  selectTrades,
  summaryFromSnapshot,
  summaryFromTrades,
  tradeRow,
};
