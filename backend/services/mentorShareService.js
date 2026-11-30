"use strict";

// Mentor Share (build-plan job 29, Elite, no AI).
//
// An Elite trader creates a read-only link for a mentor. Security first:
//   - the token is 192 random bits; only its sha256 is stored, and the full
//     link is returned once, at creation
//   - links expire, can be revoked, and stop working if the owner leaves
//     Elite; every "no" is the same LINK_NOT_AVAILABLE (no probing)
//   - the shared view is a WHITELIST: first name, numbers, trades without ids
//     or images, notes only when the owner turned them on, weekly reports.
//     Never the email, user id or anything else on the user document.

const crypto = require("crypto");
const mongoose = require("mongoose");
const ApiError = require("../utils/ApiError");
const { appConfig } = require("../config");
const { MENTOR_SHARE } = require("../config/entitlements");
const { hasFeatureLevel, tierRequiredError } = require("./entitlementService");
const MentorShare = require("../models/MentorShare");
const User = require("../models/Users");
const Trade = require("../models/Trade");
const IndianTrade = require("../models/IndianTrade");
const WeeklyReport = require("../models/WeeklyReport");
const { loadTrades } = require("./analyticsSnapshotService");
const { calculatePerformanceMetrics, withNetPnL } = require("../utils/metricEngine");
const { computePsychologyCost } = require("../utils/psychologyCost");
const { logger } = require("../utils/logger");

const DAY_MS = 24 * 60 * 60 * 1000;
const MARKETS = Object.freeze(["Forex", "Indian_Market"]);
const MAX_NOTE = 600;

const hashToken = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");
const newToken = () => crypto.randomBytes(24).toString("base64url");

function notAvailable() {
  return new ApiError(404, "This link is not available. Ask the trader for a new one.", "LINK_NOT_AVAILABLE", null, true);
}

function linkPath(token) {
  return `/mentor?t=${encodeURIComponent(token)}`;
}

function present(link, now = new Date()) {
  const expired = new Date(link.expiresAt) <= now;
  return {
    id: String(link._id),
    mentorName: link.mentorName,
    markets: link.markets,
    includeNotes: Boolean(link.includeNotes),
    tokenHint: link.tokenHint,
    createdAt: new Date(link.createdAt).toISOString(),
    expiresAt: new Date(link.expiresAt).toISOString(),
    lastViewedAt: link.lastViewedAt ? new Date(link.lastViewedAt).toISOString() : null,
    viewCount: link.viewCount || 0,
    status: link.revokedAt ? "revoked" : expired ? "expired" : "active",
  };
}

function validateInput({ mentorName, markets, includeNotes, days } = {}) {
  const name = String(mentorName || "").replace(/\s+/g, " ").trim();
  if (!name || name.length > 60) throw new ApiError(400, "Enter your mentor's name (up to 60 characters).", "VALIDATION_ERROR", null, true);
  const list = Array.isArray(markets) ? [...new Set(markets.map(String))] : [];
  if (!list.length || list.some((m) => !MARKETS.includes(m))) {
    throw new ApiError(400, "Choose Forex, Indian market or both.", "VALIDATION_ERROR", null, true);
  }
  const d = days === undefined || days === null ? MENTOR_SHARE.defaultDays : Number(days);
  if (!MENTOR_SHARE.expiryDays.includes(d)) {
    throw new ApiError(400, `The link can last ${MENTOR_SHARE.expiryDays.join(", ")} days.`, "VALIDATION_ERROR", null, true);
  }
  return { mentorName: name, markets: list, includeNotes: includeNotes === true, days: d };
}

async function createLink(user, input, { now = new Date() } = {}) {
  if (!hasFeatureLevel(user, "mentorShare", true)) throw tierRequiredError({ user, feature: "mentorShare", level: true });
  const v = validateInput(input);
  const active = await MentorShare.countDocuments({ user: user._id, revokedAt: null, expiresAt: { $gt: now } });
  if (active >= MENTOR_SHARE.maxActiveLinks) {
    throw new ApiError(422, `You can have ${MENTOR_SHARE.maxActiveLinks} active links. Revoke one to make a new link.`, "MAX_MENTOR_LINKS", null, true);
  }
  const token = newToken();
  const link = await MentorShare.create({
    user: user._id,
    tokenHash: hashToken(token),
    tokenHint: token.slice(-4),
    mentorName: v.mentorName,
    markets: v.markets,
    includeNotes: v.includeNotes,
    expiresAt: new Date(now.getTime() + v.days * DAY_MS),
  });
  const path = linkPath(token);
  const base = String(appConfig.support?.appBaseUrl || "").replace(/\/+$/, "");
  // The token leaves the server only here, once.
  return { ...present(link.toObject(), now), token, path, url: base ? `${base}${path}` : path };
}

async function listLinks(user, { now = new Date() } = {}) {
  const rows = await MentorShare.find({ user: user._id }).sort({ createdAt: -1 }).limit(20).lean();
  return {
    links: rows.map((r) => present(r, now)),
    maxActiveLinks: MENTOR_SHARE.maxActiveLinks,
    expiryDays: MENTOR_SHARE.expiryDays,
    allowed: hasFeatureLevel(user, "mentorShare", true),
  };
}

async function revokeLink(user, id, { now = new Date() } = {}) {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(404, "Link not found", "NOT_FOUND", null, true);
  const link = await MentorShare.findOneAndUpdate(
    { _id: id, user: user._id },
    { $set: { revokedAt: now } },
    { returnDocument: "after" }
  ).lean();
  if (!link) throw new ApiError(404, "Link not found", "NOT_FOUND", null, true);
  return present(link, now);
}

// ── The shared view (whitelist only) ────────────────────────────────────────

const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const round2 = (v) => (v === null ? null : Math.round(v * 100) / 100);

function tradeRow(t, includeNotes) {
  const side = String(t.type || t.tradeType || "").toUpperCase();
  const row = {
    date: new Date(t.tradeDate || t.effectiveTradeDate || t.createdAt).toISOString(),
    instrument: t.pair || t.stockSymbol || null,
    side: ["BUY", "LONG"].includes(side) ? "Long" : ["SELL", "SHORT"].includes(side) ? "Short" : null,
    entry: num(t.entryPrice),
    exit: num(t.exitPrice),
    stopLoss: num(t.stopLoss),
    target: num(t.takeProfit),
    quantity: num(t.quantity ?? t.sharesQty ?? t.lotSize),
    pnl: num(t.profit),
    emotions: Array.isArray(t.emotionalTags) ? t.emotionalTags.slice(0, 6) : [],
    mistake: t.mistakeTag || null,
    setup: t.setup || null,
    checklistPct: num(t.setupScore) === null ? null : Math.round(Number(t.setupScore)),
  };
  if (includeNotes && t.notes) row.notes = String(t.notes).slice(0, MAX_NOTE);
  return row;
}

async function marketView(userId, market, includeNotes, now) {
  const from = new Date(now.getTime() - MENTOR_SHARE.lookbackDays * DAY_MS);
  const Model = market === "Indian_Market" ? IndianTrade : Trade;
  const filter = { user: userId, deletedAt: null, effectiveTradeDate: { $gte: from, $lte: now } };
  if (market === "Forex") filter.marketType = "Forex";

  const [metricTrades, tableTrades, reports] = await Promise.all([
    loadTrades({ userId, market, dateRange: { from, to: now } }),
    Model.find(filter)
      .sort({ effectiveTradeDate: -1, _id: -1 })
      .limit(MENTOR_SHARE.maxTrades)
      .select("pair stockSymbol type tradeType entryPrice exitPrice stopLoss takeProfit quantity sharesQty lotSize profit emotionalTags mistakeTag setup setupScore tradeDate effectiveTradeDate createdAt" + (includeNotes ? " notes" : ""))
      .lean(),
    WeeklyReport.find({ user: userId, marketType: market })
      .sort({ weekEnd: -1 })
      .limit(MENTOR_SHARE.weeklyReports)
      .select("weekStart weekEnd snapshot.week snapshot.pnl snapshot.counts snapshot.rates aiFeedback")
      .lean(),
  ]);

  const perf = calculatePerformanceMetrics(metricTrades, market);
  const psych = metricTrades.length ? computePsychologyCost(withNetPnL(metricTrades, market)) : null;
  return {
    market,
    currency: market === "Indian_Market" ? "INR" : "USD",
    summary: {
      days: MENTOR_SHARE.lookbackDays,
      trades: perf.totalTrades ?? 0,
      winRate: round2(num(perf.winRate)),
      netPnL: round2(num(perf.netPnL)),
      profitFactor: round2(num(perf.profitFactor)),
      avgWin: round2(num(perf.avgWin)),
      avgLoss: round2(num(perf.avgLoss)),
    },
    emotionLeaks: (psych?.topLeaks || []).slice(0, 3).map((l) => ({ name: l.name, cost: round2(num(l.cost)), trades: num(l.count) })),
    trades: tableTrades.map((t) => tradeRow(t, includeNotes)),
    weeklyReports: reports.map((r) => ({
      week: r.snapshot?.week?.label?.replace(" (Last 7 days)", "") || new Date(r.weekStart).toISOString().slice(0, 10),
      trades: num(r.snapshot?.counts?.totalTrades),
      netPnL: round2(num(r.snapshot?.pnl?.net)),
      winRate: num(r.snapshot?.rates?.winRatePct),
      summary: typeof r.aiFeedback?.summary === "string" ? r.aiFeedback.summary.slice(0, 1200) : null,
    })),
  };
}

async function viewByToken(token, { now = new Date() } = {}) {
  const raw = String(token || "");
  if (raw.length < 20 || raw.length > 64) throw notAvailable();
  const link = await MentorShare.findOne({ tokenHash: hashToken(raw), revokedAt: null, expiresAt: { $gt: now } }).lean();
  if (!link) throw notAvailable();
  const owner = await User.findById(link.user).lean();
  if (!owner || owner.accountStatus === "disabled" || !hasFeatureLevel(owner, "mentorShare", true)) throw notAvailable();

  await MentorShare.updateOne({ _id: link._id }, { $set: { lastViewedAt: now }, $inc: { viewCount: 1 } });
  const markets = await Promise.all(link.markets.map((m) => marketView(owner._id, m, link.includeNotes, now)));
  logger.info("MENTOR_SHARE_VIEWED", { linkId: String(link._id) });
  return {
    traderName: String(owner.name || "").trim().split(/\s+/)[0] || "Trader",
    mentorName: link.mentorName,
    expiresAt: new Date(link.expiresAt).toISOString(),
    generatedAt: now.toISOString(),
    includeNotes: Boolean(link.includeNotes),
    markets,
  };
}

module.exports = { createLink, hashToken, listLinks, revokeLink, tradeRow, viewByToken };
