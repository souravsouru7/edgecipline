"use strict";

// AI Loss Debrief helpers (build-plan job 24). Pure: the facts sent to the
// model, the prompt, parsing the answer, and the no-AI fallback.

const MAX_LINE = 140;
const MAX_NOTES = 300;

const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const round2 = (n) => (n === null ? null : Math.round(n * 100) / 100);

function clip(text, max = MAX_LINE) {
  const clean = String(text || "").replace(/\s+/g, " ").replace(/^["'`]+|["'`]+$/g, "").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 40 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

function median(values) {
  const s = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Only the facts the model may use. Empty values are left out. */
function buildFacts(trade, market) {
  const t = trade || {};
  const side = String(t.type || t.tradeType || "").toUpperCase();
  const entry = num(t.entryPrice);
  const exit = num(t.exitPrice);
  const sl = num(t.stopLoss);
  const tp = num(t.takeProfit);
  const plannedRR = entry !== null && sl !== null && tp !== null && entry !== sl ? Math.abs((tp - entry) / (entry - sl)) : null;
  const actualR = entry !== null && sl !== null && exit !== null && entry !== sl
    ? ((exit - entry) / Math.abs(entry - sl)) * (["SELL", "SHORT"].includes(side) ? -1 : 1)
    : null;
  const rules = Array.isArray(t.setupRules) ? t.setupRules.filter((r) => r?.label) : [];
  const facts = {
    market: market === "Indian_Market" ? "Indian market (INR)" : "Forex (USD)",
    instrument: t.pair || t.stockSymbol || null,
    side: ["BUY", "LONG"].includes(side) ? "Long" : ["SELL", "SHORT"].includes(side) ? "Short" : null,
    entry,
    exit,
    stopLoss: sl,
    target: tp,
    quantity: num(t.quantity ?? t.sharesQty),
    pnl: num(t.profit),
    plannedRR: round2(plannedRR),
    actualR: round2(actualR),
    setup: t.setup || null,
    rulesBroken: rules.filter((r) => !r.followed).map((r) => r.label).slice(0, 8),
    rulesFollowed: rules.filter((r) => r.followed).map((r) => r.label).slice(0, 8),
    checklistScore: num(t.setupScore),
    emotions: Array.isArray(t.emotionalTags) ? t.emotionalTags.slice(0, 6) : [],
    mistake: t.mistakeTag || null,
    entryReason: t.entryBasis === "custom" ? (t.entryBasisCustom || null) : (t.entryBasis || null),
    notes: t.notes ? String(t.notes).slice(0, MAX_NOTES) : null,
  };
  return Object.fromEntries(Object.entries(facts).filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && v.length === 0)));
}

/**
 * Context from the user's earlier trades (oldest first, ending just before
 * this trade): usual loss, the day so far, the loss streak going in.
 */
function buildContext(trade, earlier) {
  const list = (earlier || []).filter((t) => Number.isFinite(Number(t?.profit)));
  const losses = list.filter((t) => Number(t.profit) < 0).slice(-30).map((t) => -Number(t.profit));
  const usualLoss = median(losses);
  const pnl = num(trade?.profit);
  const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
  const tradeDay = day(trade?.effectiveTradeDate || trade?.tradeDate);
  const sameDay = tradeDay ? list.filter((t) => day(t.effectiveTradeDate || t.tradeDate) === tradeDay) : [];
  let streak = 0;
  for (let i = list.length - 1; i >= 0 && Number(list[i].profit) < 0; i -= 1) streak += 1;
  return {
    usualLoss: round2(usualLoss),
    lossVsUsual: usualLoss && pnl !== null && pnl < 0 ? round2(-pnl / usualLoss) : null,
    tradesEarlierToday: sameDay.length,
    pnlEarlierToday: round2(sameDay.reduce((s, t) => s + Number(t.profit), 0)),
    lossesInARowBefore: streak,
  };
}

function buildPrompt(facts, context) {
  return `You are a calm, direct trading coach. The trader just closed a LOSING trade.
Write exactly two short lines:
- "why": why this loss most likely happened (behaviour or process, not the market).
- "next": one concrete action for the very next trade.

Rules:
- Each line at most ${MAX_LINE} characters, plain sentence, no emojis, no lists.
- Use ONLY the facts below. Never invent prices, emotions, rules or history.
- If the facts don't show a clear cause, say what is missing (e.g. no stop loss, no notes) and suggest logging it.
- No buy/sell signals, no price predictions, no talk about specific future market moves.

Trade facts JSON:
${JSON.stringify(facts)}

Context JSON (from the trader's own earlier trades):
${JSON.stringify(context)}

Return ONLY valid JSON: {"why": string, "next": string}`;
}

function stripFence(text) {
  return String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
}

/** { why, next } or null when the answer is unusable. */
function parseDebrief(text) {
  const cleaned = stripFence(text);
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
  const why = clip(parsed.why);
  const next = clip(parsed.next);
  return why && next ? { why, next } : null;
}

/** No-AI version from the same facts (shown when the AI is unavailable). */
function fallbackDebrief(facts, context) {
  const parts = [];
  if (facts.mistake) parts.push(`Mistake tagged: ${facts.mistake}.`);
  else if (facts.rulesBroken?.length) parts.push(`Rule broken: ${facts.rulesBroken[0]}.`);
  else if (facts.emotions?.length) parts.push(`You felt ${facts.emotions.slice(0, 2).join(" and ").toLowerCase()}.`);
  if (context.lossVsUsual >= 1.5) parts.push(`This loss was ${context.lossVsUsual}× your usual.`);
  if (context.lossesInARowBefore >= 1) parts.push(`It came after ${context.lossesInARowBefore} loss${context.lossesInARowBefore === 1 ? "" : "es"} in a row.`);
  if (!facts.stopLoss) parts.push("No stop loss was set.");
  const why = parts.length ? parts.join(" ") : "Not enough detail on this trade to see the cause.";

  let next;
  if (!facts.stopLoss || /stop/i.test(String(facts.mistake || ""))) next = "Next trade: set the stop loss before entry and don't move it.";
  else if (context.lossesInARowBefore >= 1) next = "Next trade: take a short break first, then size down until you get a win.";
  else if (facts.rulesBroken?.length) next = `Next trade: tick "${facts.rulesBroken[0]}" before you enter.`;
  else if (!facts.notes && !facts.emotions?.length) next = "Next trade: add a note and your emotion so the coach can find the cause.";
  else next = "Next trade: wait for your full setup and keep the same size.";
  return { why: clip(why), next: clip(next) };
}

module.exports = { MAX_LINE, buildContext, buildFacts, buildPrompt, clip, fallbackDebrief, median, parseDebrief };
