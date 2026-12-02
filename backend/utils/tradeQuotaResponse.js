"use strict";

// Attaches the post-create allowance snapshot to a create-trade response
// without changing the shape existing clients rely on: the trade (or batch
// result) keeps every field it had, and gains two siblings —
//
//   quota                  { market, premium, limit, used, remaining, exhausted }
//   showLastFreeTradeSheet true only when THIS save used the last free slot
//                          and the account has not dismissed the sheet yet
//   upgradePrompt          { kind, title, text, cta, upgradeTier, ... } after a
//                          revenge trade or a big loss (Free/Starter), else null
//   tiltGuard              { streak, title, text, ... } after losses in a row
//                          (Pro and up), else null
//   discipline             { followedPlan, planFollowedThisWeek } for the
//                          post-save reward sheet (single saves), else null
//
// A mongoose document is serialised through its own toJSON so schema
// transforms (hidden fields, virtuals) still apply.
function withQuota(payload, funnel, upgradePrompt = null, tiltGuard = null, discipline = null) {
  const base = payload && typeof payload.toJSON === "function" ? payload.toJSON() : payload;
  if (!base || typeof base !== "object") return base;
  return {
    ...base,
    quota: funnel?.quota || null,
    showLastFreeTradeSheet: Boolean(funnel?.showLastFreeTradeSheet),
    upgradePrompt: upgradePrompt || null,
    tiltGuard: tiltGuard || null,
    discipline: discipline || null,
  };
}

module.exports = { withQuota };
