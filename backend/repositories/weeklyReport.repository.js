const WeeklyReport = require("../models/WeeklyReport");

// aiModel values written when the feedback did NOT come from a usable Gemini
// answer: "<model>-fallback", "<model>-blocked", "unavailable", "validation-error".
const FALLBACK_AI_MODEL = /(-fallback|-blocked)$|^(unavailable|validation-error)$/;

async function findWeeklyReportsByUser(userId, marketType, limit) {
  return WeeklyReport.find({ user: userId, marketType })
    .sort({ weekStart: -1 })
    .limit(limit)
    .select("user marketType periodType weekStart weekEnd snapshot aiFeedback aiModel promptVersion tierLevel reportVersion createdAt updatedAt")
    .lean();
}

async function findWeeklyReportByIdAndUser(reportId, userId) {
  return WeeklyReport.findOne({ _id: reportId, user: userId }).lean();
}

async function findExistingRollingReport(userId, marketType, weekStart, weekEnd) {
  return WeeklyReport.findOne({
    user: userId,
    marketType,
    periodType: "rolling7d",
    weekStart,
    weekEnd,
  })
    .select("snapshot aiFeedback aiModel tierLevel reportVersion promptVersion")
    .lean();
}

async function upsertRollingWeeklyReport(userId, marketType, weekStart, weekEnd, snapshot) {
  return WeeklyReport.findOneAndUpdate(
    { user: userId, marketType, periodType: "rolling7d", weekStart, weekEnd },
    {
      $setOnInsert: { user: userId, marketType, periodType: "rolling7d", weekStart, weekEnd },
      $set: { snapshot },
    },
    { returnDocument: "after", upsert: true }
  );
}

async function updateWeeklyReportById(reportId, update) {
  return WeeklyReport.findByIdAndUpdate(reportId, update, { returnDocument: "after" });
}

async function findRecentlyGeneratedWeeklyReport(userId, marketType, since) {
  return WeeklyReport.findOne({
    user: userId,
    marketType,
    periodType: "rolling7d",
    aiFeedback: { $ne: null },
    // A report built from our own stats (Gemini failed, returned unusable
    // JSON, or tripped the advice filter) must not lock the trader out of
    // getting the real one. Neither may the zero-trade placeholder (aiModel
    // ""), or logging the week's first trades would be locked out.
    aiModel: { $not: FALLBACK_AI_MODEL, $nin: ["", null] },
    // The lock starts when usable AI feedback was written (aiGeneratedAt),
    // not when the day's document was created or its snapshot refreshed.
    // Pre-tier reports have no aiGeneratedAt and fall back to createdAt.
    $or: [
      { aiGeneratedAt: { $gte: since } },
      { aiGeneratedAt: null, createdAt: { $gte: since } },
    ],
  })
    .sort({ aiGeneratedAt: -1, createdAt: -1 })
    .select("_id user marketType periodType aiFeedback aiModel tierLevel aiGeneratedAt snapshot.source createdAt updatedAt");
}

module.exports = {
  findExistingRollingReport,
  findRecentlyGeneratedWeeklyReport,
  findWeeklyReportByIdAndUser,
  findWeeklyReportsByUser,
  updateWeeklyReportById,
  upsertRollingWeeklyReport,
};
