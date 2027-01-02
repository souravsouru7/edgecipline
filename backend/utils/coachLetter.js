"use strict";

// AI Monthly Coach Letter helpers (build-plan job 28). Pure: the facts the
// model may use (from the Monthly Review snapshot), the prompt, parsing, the
// "numbers must come from the facts" check, and the no-AI fallback letter.

const SECTIONS = ["opening", "wins", "leaks", "focus", "closing"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

function monthLabel(month) {
  const [y, m] = String(month).split("-").map(Number);
  return MONTHS[m - 1] ? `${MONTHS[m - 1]} ${y}` : String(month);
}

function firstName(user) {
  const name = String(user?.name || "").trim().split(/\s+/)[0] || "";
  return name.length > 30 ? name.slice(0, 30) : name;
}

function money(v, currency) {
  const n = Math.round(Math.abs(Number(v) || 0));
  return `${v < 0 ? "-" : ""}${currency}${n.toLocaleString(currency === "₹" ? "en-IN" : "en-US")}`;
}

/** The model copies raw facts ("-₹10860.92", "net PnL"); write them like the rest of the app. */
function tidyLetterText(text) {
  return String(text || "")
    .replace(/([₹$])(\d+(?:,\d+)*(?:\.\d+)?)/g, (_, symbol, digits) => money(Number(digits.replace(/,/g, "")), symbol))
    .replace(/\bnet PnL\b/gi, "net P&L")
    .replace(/\bPnL\b/g, "P&L");
}

/** Compact, letter-relevant facts from the Monthly Review snapshot. */
function buildFacts(snapshot, currency) {
  const p = snapshot?.performance || {};
  const vs = snapshot?.vsPreviousMonth || {};
  const psych = snapshot?.psychology || null;
  const refl = snapshot?.reflections || {};
  const facts = {
    month: monthLabel(snapshot?.month),
    currency,
    trades: num(p.trades),
    tradingDays: num(snapshot?.sample?.tradingDays),
    winRatePct: num(p.winRate),
    netPnL: num(p.netPnL),
    profitFactor: num(p.profitFactor),
    avgWin: num(p.avgWin),
    avgLoss: num(p.avgLoss),
    previousMonth: vs.trades ? { trades: num(vs.trades), netPnL: num(vs.netPnL), winRatePct: num(vs.winRate) } : null,
    change: vs.trades ? { netPnL: num(vs.deltas?.netPnL), winRatePts: num(vs.deltas?.winRate), trades: num(vs.deltas?.trades) } : null,
    emotionCost: psych ? num(psych.totalPsychologyCost) : null,
    topLeaks: psych?.topLeaks?.length ? psych.topLeaks.slice(0, 3).map((l) => ({ name: l.name, cost: num(l.cost), trades: num(l.count) })) : null,
    reflectionDays: num(refl.submittedDays),
    planAdherencePct: num(refl.planAdherencePct),
    missionsCompleted: num(snapshot?.missions?.completed),
    missionNames: snapshot?.missions?.names?.slice(0, 3) || null,
    recommendations: (snapshot?.recommendations || []).slice(0, 3).map((r) => ({ title: r.title, evidence: r.evidence })),
  };
  return Object.fromEntries(Object.entries(facts).filter(([, v]) => v !== null && v !== undefined && !(Array.isArray(v) && v.length === 0)));
}

/**
 * The month's figures printed next to the letter in the PDF. Same source as
 * the letter's facts, so the cards and the text agree. Null = not known.
 */
function letterStats(snapshot, currency) {
  const f = buildFacts(snapshot, currency);
  const leaks = (snapshot?.psychology?.topLeaks || []).slice(0, 3)
    .map((l) => ({ name: l.name, type: l.type || null, cost: num(l.cost), trades: num(l.count) }))
    .filter((l) => l.name && l.cost !== null);
  return {
    currency,
    trades: f.trades ?? null,
    tradingDays: f.tradingDays ?? null,
    netPnL: f.netPnL ?? null,
    netPnLChange: f.change?.netPnL ?? null,
    winRatePct: f.winRatePct ?? null,
    winRateChange: f.change?.winRatePts ?? null,
    profitFactor: f.profitFactor ?? null,
    avgWin: f.avgWin ?? null,
    avgLoss: f.avgLoss ?? null,
    planAdherencePct: f.planAdherencePct ?? null,
    emotionCost: f.emotionCost ?? null,
    leaks,
  };
}

function buildPrompt({ name, facts, maxChars }) {
  return `You are a warm, honest trading coach writing a short personal letter to your trader${name ? `, ${name}` : ""}, about their month.

Facts for ${facts.month} (JSON, the only data you may use):
${JSON.stringify(facts)}

Write the letter as five short parts:
- "opening": one or two sentences greeting them about this month (do not start with "Dear", it is added for you).
- "wins": what genuinely improved or went well, with the numbers that show it.
- "leaks": what still cost them money (emotions, habits), kindly but directly, with the numbers.
- "focus": ONE concrete focus for next month, with a simple daily rule.
- "closing": one or two encouraging sentences.

Rules:
- Each part at most ${maxChars} characters, plain sentences, no lists, no emojis, no markdown.
- Use ONLY numbers that appear in the facts (you may round them). Never invent numbers, trades or history.
- Write money with the facts' currency symbol and digits: "-$629", "$1,035", "₹4,949". Use commas and no decimals. Never spell it out ("negative 629 dollars"). Say "P&L", never "PnL".
- If there is no previous month, don't compare to one.
- No buy/sell signals, no price targets, no predictions about markets or instruments.
- Do not sign the letter; the signature is added for you.

Return ONLY valid JSON: {"opening": string, "wins": string, "leaks": string, "focus": string, "closing": string}`;
}

function clip(text, max) {
  const clean = String(text || "").replace(/\s+/g, " ").replace(/^["'`]+|["'`]+$/g, "").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trim()}…`;
}

function parseLetter(text, maxChars) {
  const cleaned = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  let parsed = null;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const m = cleaned.match(/\{[\s\S]*\}/);
    if (m) {
      try { parsed = JSON.parse(m[0]); } catch { parsed = null; }
    }
  }
  if (!parsed || typeof parsed !== "object") return null;
  const letter = {};
  for (const key of SECTIONS) {
    letter[key] = clip(tidyLetterText(parsed[key]), maxChars);
    if (!letter[key]) return null;
  }
  return letter;
}

/** Every number anywhere in the facts (absolute values). */
function factNumbers(facts) {
  const out = [];
  const walk = (v) => {
    if (typeof v === "number" && Number.isFinite(v)) out.push(Math.abs(v));
    else if (typeof v === "string") (v.match(/\d+(?:\.\d+)?/g) || []).forEach((n) => out.push(Number(n)));
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(facts);
  return out;
}

/**
 * True when every number in `text` is close to a fact number (rounding
 * allowed: within 1 or 1%), or is a small count/date-like number (<= 31).
 */
function numbersMatchFacts(text, facts) {
  const known = factNumbers(facts);
  const found = (String(text).match(/\d[\d,]*(?:\.\d+)?/g) || []).map((n) => Number(n.replace(/,/g, "")));
  return found.every((n) => n <= 31 || known.some((k) => Math.abs(k - n) <= Math.max(1, k * 0.01)));
}

/** A plain letter from the same facts (shown when the AI is unavailable). */
function fallbackLetter(facts) {
  const c = facts.currency || "₹";
  const opening = `Here is your look back at ${facts.month}: ${facts.trades ?? 0} trades over ${facts.tradingDays ?? 0} trading days.`;
  const winsParts = [];
  if (facts.winRatePct !== undefined) winsParts.push(`You won ${facts.winRatePct}% of your trades`);
  if (facts.netPnL !== undefined) winsParts.push(`and finished at ${money(facts.netPnL, c)}`);
  if (facts.change?.netPnL > 0) winsParts.push(`— ${money(facts.change.netPnL, c)} better than last month`);
  const wins = winsParts.length ? `${winsParts.join(" ")}.` : "You kept showing up and logging your trades.";
  const leak = facts.topLeaks?.[0];
  const leaks = leak
    ? `Your biggest leak was ${leak.name}: it cost you ${money(Math.abs(leak.cost || 0), c)} across ${leak.trades} trade${leak.trades === 1 ? "" : "s"}.`
    : "No single emotion stood out as a big leak this month — keep tagging your trades so it stays that way.";
  const rec = facts.recommendations?.[0];
  const focus = rec ? `For next month, focus on one thing: ${rec.title.replace(/\.$/, "")}. ${rec.evidence || ""}`.trim() : "For next month, focus on one thing: follow your checklist before every single entry.";
  const closing = "One habit at a time is how discipline is built. I'll be here next month to look at it with you.";
  return { opening, wins, leaks, focus, closing };
}

module.exports = { SECTIONS, buildFacts, buildPrompt, fallbackLetter, firstName, letterStats, monthLabel, numbersMatchFacts, parseLetter };
