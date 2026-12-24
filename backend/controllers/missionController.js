const asyncHandler = require("../utils/asyncHandler");
const { success, paginated, buildPagination } = require("../utils/apiResponse");
const missionService = require("../services/missionService");
const { recommendMissions, getUserBehaviorProfile } = require("../services/aiMissionRecommendationService");

// ─── Templates (read-only for users) ─────────────────────────────────────────

// Tier level of the requesting user (Phase 3).
async function levelOf(req) {
  return (await missionService.resolveMissionLevel(req.user._id, req.user)).level;
}

exports.getTemplates = asyncHandler(async (req, res) => {
  const { category, difficulty } = req.query;
  const templates = await missionService.getAllTemplates({ category, difficulty, isActive: true, level: await levelOf(req), userId: req.user._id });
  success(res, templates);
});

// Start a mission picked from Browse (assign + accept).
exports.startFromTemplate = asyncHandler(async (req, res) => {
  const mission = await missionService.startFromTemplate(req.user._id, req.params.id, { user: req.user });
  success(res, mission, { message: "Mission started", statusCode: 201 });
});

// Elite: create a custom mission (403 TIER_REQUIRED below Elite).
exports.createCustomMission = asyncHandler(async (req, res) => {
  const mission = await missionService.createCustomMission(req.user._id, req.body || {}, { user: req.user });
  success(res, mission, { message: "Custom mission created", statusCode: 201 });
});

// ─── Active missions ──────────────────────────────────────────────────────────

exports.getActiveMissions = asyncHandler(async (req, res) => {
  const missions = await missionService.getActiveMissions(req.user._id, { level: await levelOf(req) });
  success(res, missions);
});

// ─── Mission history ──────────────────────────────────────────────────────────

exports.getMissionHistory = asyncHandler(async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 20, 50);
  const page = Math.max(Number(req.query.page) || 1, 1);

  const result = await missionService.getMissionHistory(req.user._id, { limit, page, level: await levelOf(req) });
  paginated(res, result.items, buildPagination({ page: result.page, limit: result.limit, total: result.total }));
});

// ─── Single mission ───────────────────────────────────────────────────────────

exports.getMission = asyncHandler(async (req, res) => {
  const mission = await missionService.getMissionById(req.user._id, req.params.id, { level: await levelOf(req) });
  success(res, mission);
});

// ─── Stats ────────────────────────────────────────────────────────────────────

exports.getMissionStats = asyncHandler(async (req, res) => {
  const stats = await missionService.getMissionStats(req.user._id);
  success(res, stats);
});

// ─── Lifecycle actions ────────────────────────────────────────────────────────

exports.acceptMission = asyncHandler(async (req, res) => {
  const mission = await missionService.acceptMission(req.user._id, req.params.id, { user: req.user });
  success(res, mission, { message: "Mission accepted" });
});

exports.archiveMission = asyncHandler(async (req, res) => {
  const mission = await missionService.archiveMission(req.user._id, req.params.id);
  success(res, mission, { message: "Mission archived" });
});

// ─── AI Recommendations ───────────────────────────────────────────────────────

exports.getRecommendations = asyncHandler(async (req, res) => {
  const lookbackDays = Math.min(Number(req.query.lookback) || 30, 90);
  const result = await recommendMissions(req.user._id, { maxRecommendations: 3, lookbackDays, user: req.user });
  success(res, result);
});

exports.getBehaviorProfile = asyncHandler(async (req, res) => {
  const lookbackDays = Math.min(Number(req.query.lookback) || 30, 90);
  const profile = await getUserBehaviorProfile(req.user._id, lookbackDays);
  success(res, profile);
});
