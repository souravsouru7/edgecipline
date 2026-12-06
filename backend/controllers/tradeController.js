const asyncHandler = require("../utils/asyncHandler");
const tradeService = require("../services/trade.service");
const tradeQuotaService = require("../services/tradeQuotaService");
const freeTierFunnelService = require("../services/freeTierFunnelService");
const { paginated, success } = require("../utils/apiResponse");
const { withQuota } = require("../utils/tradeQuotaResponse");
const { disciplineBounded } = require("../services/disciplineCount.service");
const { recordFunnelBounded, runAfterResponse, tiltGuardBounded, upgradePromptBounded } = require("../utils/postCommit");
const { debriefSavedTrades } = require("../services/lossDebriefService");

exports.getTradeQuota = asyncHandler(async (req, res) => {
  const quota = await tradeQuotaService.getQuota({
    user: req.user,
    market: tradeQuotaService.FOREX,
  });
  // Accounts that filled the allowance before the funnel existed get their
  // T0 stamped the first time the client asks — see the service for why.
  await freeTierFunnelService.backfillExhaustedState({
    user: req.user,
    market: tradeQuotaService.FOREX,
    quota,
  });
  success(res, { quota });
});

async function enforceOrRollback(user, market, trades, ocrJobId = null) {
  const outcome = await tradeQuotaService.enforceFreeTradeSlots({ user, market, trades });
  if (outcome.ok) return;
  await tradeQuotaService.rollbackFreeTradeInsert({
    user,
    market,
    tradeIds: trades.map((t) => t._id),
  });
  if (ocrJobId) {
    const { releaseOcrJobClaim } = require("../services/ocrJob.service");
    await releaseOcrJobClaim(user._id, ocrJobId);
  }
  throw outcome.error;
}

exports.createTrade = asyncHandler(async (req, res) => {
  // Gate before the service does any work — an OCR job gets claimed and a
  // trade document built in there, so failing later would burn the job.
  await tradeQuotaService.assertCanCreateTrades({
    user: req.user,
    market: tradeQuotaService.FOREX,
    count: 1,
  });
  const trade = await tradeService.createTrade(req.user._id, req.body, {
    accountCreatedAt: req.user.createdAt,
  });
  // Atomic enforcement: a save that raced past the pre-check is undone.
  await enforceOrRollback(req.user, tradeQuotaService.FOREX, trade ? [trade] : [], req.body?.ocrJobId);
  // Re-count after the insert so the client can render "1 free trade left"
  // from this response alone, and stamp T0 if that was the last slot.
  const funnel = await recordFunnelBounded({
    user: req.user,
    market: tradeQuotaService.FOREX,
  });
  const saved = trade ? [trade] : [];
  const [upgradePrompt, tiltGuard, discipline] = await Promise.all([
    upgradePromptBounded({ user: req.user, market: "Forex", trades: saved }),
    tiltGuardBounded({ user: req.user, market: "Forex", trades: saved }),
    disciplineBounded({ user: req.user, trade }),
  ]);
  success(res, withQuota(trade, funnel, upgradePrompt, tiltGuard, discipline), { statusCode: 201, message: "Trade created" });
  // AI Loss Debrief (Pro and up) — after the response, never slows the save.
  runAfterResponse("LOSS_DEBRIEF_FAILED", () => debriefSavedTrades({ user: req.user, market: "Forex", trades: saved }));
});

exports.createTradesBatch = asyncHandler(async (req, res) => {
  // A batch is all-or-nothing against the allowance: importing 5 trades with
  // 1 slot left is rejected outright rather than silently truncated, so the
  // user never thinks trades were saved when they were not.
  const requested = Array.isArray(req.body?.trades) ? req.body.trades.length : 0;
  if (requested > 0) {
    await tradeQuotaService.assertCanCreateTrades({
      user: req.user,
      market: tradeQuotaService.FOREX,
      count: requested,
    });
  }
  const result = await tradeService.createTradesBatch(req.user._id, req.body, {
    accountCreatedAt: req.user.createdAt,
  });
  // All-or-nothing, like the pre-check: if any trade is over the limit the
  // whole batch is removed.
  await enforceOrRollback(
    req.user,
    tradeQuotaService.FOREX,
    result?.trades || [],
    req.body?.ocrJobId || (Array.isArray(req.body?.trades) ? req.body.trades.find((t) => t?.ocrJobId)?.ocrJobId : null)
  );
  const funnel = await recordFunnelBounded({
    user: req.user,
    market: tradeQuotaService.FOREX,
  });
  const [upgradePrompt, tiltGuard] = await Promise.all([
    upgradePromptBounded({ user: req.user, market: "Forex", trades: result?.trades || [] }),
    tiltGuardBounded({ user: req.user, market: "Forex", trades: result?.trades || [] }),
  ]);
  success(res, withQuota(result, funnel, upgradePrompt, tiltGuard), { statusCode: 201, message: "Trades created" });
  runAfterResponse("LOSS_DEBRIEF_FAILED", () => debriefSavedTrades({ user: req.user, market: "Forex", trades: result?.trades || [] }));
});

exports.getTrades = asyncHandler(async (req, res) => {
  const result = await tradeService.getTrades(req.user._id, req.validated.query);
  // `summary` is null on cursor pages after the first; the client keeps the
  // copy it got from page one rather than expecting it on every response.
  paginated(res, result.items, result.pagination, { summary: result.summary });
});

exports.getTrade = asyncHandler(async (req, res) => {
  const trade = await tradeService.getTrade(req.user._id, req.params.id);
  success(res, trade);
});

exports.getTradeStatus = asyncHandler(async (req, res) => {
  const tradeStatus = await tradeService.getTradeStatus(req.user._id, req.params.id);
  success(res, tradeStatus);
});

exports.updateTrade = asyncHandler(async (req, res) => {
  const trade = await tradeService.updateTrade(req.user._id, req.params.id, req.body, {
    accountCreatedAt: req.user.createdAt,
  });
  success(res, trade);
});

exports.deleteTrade = asyncHandler(async (req, res) => {
  const result = await tradeService.deleteTrade(req.user._id, req.params.id);
  success(res, result, { message: "Trade deleted" });
});

exports.restoreTrade = asyncHandler(async (req, res) => {
  const result = await tradeService.restoreTrade(req.user._id, req.params.id);
  success(res, result, { message: "Trade restored" });
});
