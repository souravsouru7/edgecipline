"use strict";

const MissionTemplate = require("../models/MissionTemplate");
const MissionAssignment = require("../models/MissionAssignment");
const User = require("../models/Users");
const ApiError = require("../utils/ApiError");
const { logger } = require("../utils/logger");
const { toObjectId } = require("../utils/objectId");
const usageCounterService = require("./usageCounterService");
const { refreshMissionCatalog } = require("../utils/missionCatalog");
const {
  MAX_ACTIVE_MISSIONS,
  MAX_OPEN_CUSTOM_MISSIONS,
  buildProgressDetail,
  canUseLevel,
  missionLevelRank,
  normalizeMissionLevel,
  requiredTierForLevel,
  templateLevel,
  validateCustomMission,
} = require("../utils/missionTiers");

// ── Tiers (Phase 3, T10) ─────────────────────────────────────────────────────
const ENTITLEMENT_FIELDS = "role subscriptionStatus subscriptionPlan subscriptionExpiry playEntitlementExpiry appStoreEntitlementExpiry trial entitlements proTaste";
const MISSION_LEASE_MS = 30 * 1000;

async function resolveMissionLevel(userId, user = null) {
  const { featureLevel } = require("./entitlementService");
  const doc = user || await User.findById(userId).select(ENTITLEMENT_FIELDS).lean();
  return { level: normalizeMissionLevel(featureLevel(doc, "missions")), doc };
}

function tierRequired(doc, level) {
  const { tierRequiredError } = require("./entitlementService");
  return tierRequiredError({ user: doc, feature: "missions", level });
}

async function withUserLease(userId, key, fn) {
  const lease = await usageCounterService.tryLock(userId, key, MISSION_LEASE_MS);
  if (!lease) {
    throw new ApiError(409, "Another mission update is in progress. Please try again.", "MISSION_BUSY");
  }
  try {
    return await fn();
  } finally {
    await usageCounterService.unlock(userId, key, lease).catch(() => {});
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function buildSnapshot(template) {
  return {
    name:              template.name,
    description:       template.description,
    category:          template.category,
    difficulty:        template.difficulty,
    validationType:    template.validationType,
    progressMode:      template.progressMode,
    target:            template.target,
    unit:              template.unit,
    validationConfig:  template.validationConfig || {},
    coachMessage:      template.coachMessage || null,
    completionMessage: template.completionMessage || null,
    reward:            template.reward || {},
    requiredPlan:      template.requiredPlan || null,
  };
}

function progressPercent(assignment) {
  const { missionSnapshot, currentProgress, percentNumerator, percentDenominator } = assignment;
  const mode = missionSnapshot?.progressMode;
  if (mode === "percentage") {
    if (!percentDenominator) return 0;
    const pct = Math.round((percentNumerator / percentDenominator) * 100);
    return Math.min(pct, 100);
  }
  const target = missionSnapshot?.target || 1;
  return Math.min(Math.round((currentProgress / target) * 100), 100);
}

// `level` (optional): the viewer's mission level. Adds tier annotations and,
// for Pro and Elite, the richer progress detail. Without it the shape is
// exactly the pre-tier one plus requiredTier.
function formatAssignment(a, { level = null } = {}) {
  const snap = a.missionSnapshot || {};
  const required = templateLevel(snap);
  const tierFields = {
    requiredTier: requiredTierForLevel(required),
    personalised: Boolean(a.personalisation),
    isCustom: Boolean(a.isCustom),
    ...(a.personalisation ? { personalisation: a.personalisation } : {}),
    ...(level ? { locked: a.status === "available" && !canUseLevel(level, required) } : {}),
    ...(level && missionLevelRank(level) >= missionLevelRank("advanced") ? { progressDetail: buildProgressDetail(a) } : {}),
  };
  return {
    ...tierFields,
    id: a._id,
    templateId: a.template,
    status: a.status,
    name: snap.name,
    description: snap.description,
    category: snap.category,
    difficulty: snap.difficulty,
    progressMode: snap.progressMode,
    unit: snap.unit,
    currentProgress: a.currentProgress,
    target: snap.target,
    progressPercent: progressPercent(a),
    consecutiveCount: a.consecutiveCount,
    percentNumerator: a.percentNumerator,
    percentDenominator: a.percentDenominator,
    coachMessage: snap.coachMessage,
    completionMessage: snap.completionMessage,
    reward: snap.reward,
    recommendedBy: a.recommendedBy,
    recommendationReason: a.recommendationReason,
    pickRank: a.pickRank ?? null,
    acceptedAt: a.acceptedAt,
    startedAt: a.startedAt,
    completedAt: a.completedAt,
    archivedAt: a.archivedAt,
    expiresAt: a.expiresAt,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
    requiredPlan: snap.requiredPlan || null,
  };
}

// Risk % needs the trader's account size (Settings → Trading limits). Until one
// market has it, missions built on it carry setupNeeded: "account_size".
async function withSetupNeeded(userId, items, typeOf) {
  if (!items.some((item) => typeOf(item) === "risk_per_trade")) return items;
  const user = await User.findById(userId).select("riskLimits").lean().catch(() => null);
  const sized = ["Forex", "Indian_Market"].some((m) => Number(user?.riskLimits?.[m]?.accountSize) > 0);
  if (sized) return items;
  return items.map((item) => (typeOf(item) === "risk_per_trade" ? { ...item, setupNeeded: "account_size" } : item));
}

// ─── Mission Template CRUD ───────────────────────────────────────────────────

async function getAllTemplates({ category, difficulty, isActive = true, level = null, userId = null } = {}) {
  const filter = {};
  if (level) {
    // Traders never see someone's own mission, and always get the full set.
    filter.ownerUser = null;
    await ensureSeeded();
  }
  if (isActive !== null) filter.isActive = isActive;
  if (category) filter.category = category;
  if (difficulty) filter.difficulty = difficulty;

  const templates = await MissionTemplate.find(filter).sort({ sortOrder: 1, createdAt: 1 }).lean();
  if (!level) return templates;
  // Everything stays listed (browse / upsell); locked ones can't be accepted.
  const listed = templates.map((t) => {
    const required = templateLevel(t);
    return { ...t, requiredTier: requiredTierForLevel(required), locked: !canUseLevel(level, required) };
  });
  return userId ? withSetupNeeded(userId, listed, (t) => t.validationType) : listed;
}

async function getTemplateById(templateId) {
  const t = await MissionTemplate.findById(templateId).lean();
  if (!t) throw new ApiError(404, "Mission template not found", "MISSION_TEMPLATE_NOT_FOUND");
  return t;
}

async function createTemplate(data) {
  const template = new MissionTemplate(data);
  await template.save();
  await refreshMissionCatalog();
  return template.toObject();
}

async function updateTemplate(templateId, updates) {
  const template = await MissionTemplate.findByIdAndUpdate(
    templateId,
    { $set: updates },
    { new: true, runValidators: true }
  ).lean();
  if (!template) throw new ApiError(404, "Mission template not found", "MISSION_TEMPLATE_NOT_FOUND");
  await refreshMissionCatalog();
  return template;
}

async function deactivateTemplate(templateId) {
  return updateTemplate(templateId, { isActive: false });
}

// ─── Mission Assignment Lifecycle ────────────────────────────────────────────

/**
 * Assign a mission to a user (status = 'available').
 * Called by the AI recommendation engine or by admin push.
 * Idempotent — if an active/available assignment already exists, returns it.
 */
async function assignMission(userId, templateId, {
  recommendedBy = "system",
  recommendationReason = null,
  personalisation = null,
  snapshotOverrides = null,
  pickRank = null,
} = {}) {
  const template = await getTemplateById(templateId);
  if (!template.isActive) {
    throw new ApiError(400, "Mission template is not active", "MISSION_INACTIVE");
  }

  // Idempotency check
  const existing = await MissionAssignment.findOne({
    user: userId,
    template: templateId,
    status: { $in: ["available", "accepted", "active"] },
  }).lean();
  if (existing) return formatAssignment(existing);

  const expiresAt = template.expiryDays
    ? new Date(Date.now() + template.expiryDays * 24 * 60 * 60 * 1000)
    : null;

  const assignment = new MissionAssignment({
    user: userId,
    template: templateId,
    status: "available",
    missionSnapshot: { ...buildSnapshot(template), ...(snapshotOverrides || {}) },
    recommendedBy,
    recommendationReason,
    personalisation,
    pickRank,
    expiresAt,
  });

  try {
    await assignment.save();
  } catch (error) {
    // Concurrent assign of the same template: the partial unique index lets
    // exactly one through; the other returns that one.
    if (error?.code === 11000) {
      const winner = await MissionAssignment.findOne({
        user: userId,
        template: templateId,
        status: { $in: ["available", "accepted", "active"] },
      }).lean();
      if (winner) return formatAssignment(winner);
    }
    throw error;
  }
  logger.info("[Mission] Assigned mission", { userId, templateId, recommendedBy });
  return formatAssignment(assignment.toObject());
}

/**
 * User accepts a mission → status: 'available' → 'active'.
 * Enforces the 3-mission cap.
 */
async function acceptMission(userId, assignmentId, { user = null } = {}) {
  const { level, doc } = await resolveMissionLevel(userId, user);
  // One accept per user at a time, so the 3-active cap can't be overshot by
  // parallel requests (count-then-activate is otherwise racy).
  return withUserLease(userId, "missions-accept", () => acceptUnlocked(userId, assignmentId, level, doc));
}

async function acceptUnlocked(userId, assignmentId, level, doc) {
  const assignment = await MissionAssignment.findOne({ _id: assignmentId, user: userId });
  if (!assignment) throw new ApiError(404, "Mission not found", "MISSION_NOT_FOUND");
  if (assignment.status === "active") return formatAssignment(assignment.toObject(), { level }); // idempotent
  if (!["available", "accepted"].includes(assignment.status)) {
    throw new ApiError(400, `Cannot accept a mission with status '${assignment.status}'`, "INVALID_MISSION_STATUS");
  }

  // Tier gate (replaces the legacy premium check; "premium" snapshots = Pro).
  // Missions already active are never touched by a tier change.
  const required = templateLevel(assignment.missionSnapshot || {});
  if (!canUseLevel(level, required)) throw tierRequired(doc, required);

  // Cap at 3 active missions
  const activeCount = await MissionAssignment.countDocuments({
    user: userId,
    status: { $in: ["accepted", "active"] },
    _id: { $ne: assignmentId },
    // Discipline Programme weeks never use up the user's own mission slots.
    recommendedBy: { $ne: "programme" },
  });
  if (activeCount >= MAX_ACTIVE_MISSIONS) {
    throw new ApiError(
      422,
      `You can have at most ${MAX_ACTIVE_MISSIONS} active missions at a time`,
      "MAX_ACTIVE_MISSIONS_REACHED"
    );
  }

  const now = new Date();
  assignment.status = "active";
  assignment.acceptedAt = assignment.acceptedAt || now;
  assignment.startedAt = now;
  await assignment.save();

  logger.info("[Mission] Mission accepted", { userId, assignmentId });
  return formatAssignment(assignment.toObject(), { level });
}

/**
 * Start a mission straight from Browse: assign + accept in one go. Tier is
 * checked before anything is written, so a locked pick leaves no record.
 */
async function startFromTemplate(userId, templateId, { user = null } = {}) {
  const template = await getTemplateById(templateId);
  if (!template.isActive || (template.ownerUser && String(template.ownerUser) !== String(userId))) {
    throw new ApiError(404, "Mission not found", "MISSION_NOT_FOUND");
  }
  const { level, doc } = await resolveMissionLevel(userId, user);
  const required = templateLevel(template);
  if (!canUseLevel(level, required)) throw tierRequired(doc, required);
  // Full slots and nothing open for this mission yet: refuse before writing.
  const open = await MissionAssignment.exists({ user: userId, template: templateId, status: { $in: ["available", "accepted", "active"] } });
  if (!open) {
    const activeCount = await MissionAssignment.countDocuments({
      user: userId, status: { $in: ["accepted", "active"] }, recommendedBy: { $ne: "programme" },
    });
    if (activeCount >= MAX_ACTIVE_MISSIONS) {
      throw new ApiError(422, `You can have at most ${MAX_ACTIVE_MISSIONS} active missions at a time`, "MAX_ACTIVE_MISSIONS_REACHED");
    }
  }
  const assignment = await assignMission(userId, templateId, { recommendedBy: "user" });
  return acceptMission(userId, assignment.id || assignment._id, { user });
}

/**
 * User archives a mission (gives up) → status: 'active' → 'archived'.
 */
async function archiveMission(userId, assignmentId) {
  const assignment = await MissionAssignment.findOne({ _id: assignmentId, user: userId });
  if (!assignment) throw new ApiError(404, "Mission not found", "MISSION_NOT_FOUND");
  if (assignment.status === "archived") return formatAssignment(assignment.toObject());
  if (!["active", "accepted", "available"].includes(assignment.status)) {
    throw new ApiError(400, `Cannot archive a mission with status '${assignment.status}'`, "INVALID_MISSION_STATUS");
  }

  assignment.status = "archived";
  assignment.archivedAt = new Date();
  await assignment.save();

  logger.info("[Mission] Mission archived", { userId, assignmentId });
  return formatAssignment(assignment.toObject());
}

/**
 * Mark a mission as completed. Called by missionProgressService.
 */
async function completeMission(userId, assignmentId) {
  const assignment = await MissionAssignment.findOne({ _id: assignmentId, user: userId });
  if (!assignment) throw new ApiError(404, "Mission not found", "MISSION_NOT_FOUND");
  if (assignment.status === "completed") return formatAssignment(assignment.toObject());
  if (assignment.status !== "active") {
    throw new ApiError(400, "Only active missions can be completed", "INVALID_MISSION_STATUS");
  }

  const snap = assignment.missionSnapshot || {};
  const reward = snap.reward || {};

  assignment.status = "completed";
  assignment.completedAt = new Date();
  assignment.reward = {
    badge: reward.badge || "discipline_badge",
    badgeLabel: reward.badgeLabel || "Discipline Badge",
    badgeColor: reward.badgeColor || "#0D9E6E",
    completionMessage: reward.completionMessage || "Mission complete. Well done.",
    grantedAt: new Date(),
  };
  assignment.rewardGrantedAt = new Date();
  await assignment.save();

  logger.info("[Mission] Mission completed", { userId, assignmentId, mission: snap.name });
  return formatAssignment(assignment.toObject());
}

// ─── Queries ─────────────────────────────────────────────────────────────────

async function getActiveMissions(userId, { level = null } = {}) {
  const assignments = await MissionAssignment.find({
    user: userId,
    status: { $in: ["active", "available"] },
  })
    .sort({ startedAt: -1, createdAt: -1 })
    .lean();

  const typeById = new Map(assignments.map((a) => [String(a._id), a.missionSnapshot?.validationType]));
  return withSetupNeeded(userId, assignments.map((a) => formatAssignment(a, { level })), (m) => typeById.get(String(m.id)));
}

// Elite: a mission the trader defines from metrics the progress engine
// already tracks. Private template (never browsable or recommended) + an
// available assignment, then the normal accept / progress / completion path.
async function createCustomMission(userId, body = {}, { user = null } = {}) {
  const { level, doc } = await resolveMissionLevel(userId, user);
  if (!canUseLevel(level, "custom")) throw tierRequired(doc, "custom");
  const checked = validateCustomMission(body);
  if (!checked.ok) {
    throw new ApiError(400, checked.errors.join("; "), "VALIDATION_ERROR", { errors: checked.errors });
  }
  return withUserLease(userId, "missions-custom", async () => {
    const open = await MissionAssignment.countDocuments({
      user: userId,
      isCustom: true,
      status: { $in: ["available", "accepted", "active"] },
    });
    if (open >= MAX_OPEN_CUSTOM_MISSIONS) {
      throw new ApiError(422, `You can have at most ${MAX_OPEN_CUSTOM_MISSIONS} open custom missions`, "MAX_CUSTOM_MISSIONS_REACHED");
    }
    const template = await MissionTemplate.create({ ...checked.template, ownerUser: userId });
    const assignment = await MissionAssignment.create({
      user: userId,
      template: template._id,
      status: "available",
      missionSnapshot: buildSnapshot(template.toObject()),
      recommendedBy: "system",
      recommendationReason: "Custom mission",
      isCustom: true,
    });
    logger.info("[Mission] Custom mission created", { userId, templateId: template._id });
    return formatAssignment(assignment.toObject(), { level });
  });
}

async function getMissionHistory(userId, { limit = 20, page = 1, level = null } = {}) {
  const skip = (page - 1) * limit;
  const [items, total] = await Promise.all([
    MissionAssignment.find({ user: userId, status: { $in: ["completed", "archived", "expired"] } })
      .sort({ completedAt: -1, archivedAt: -1, updatedAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    MissionAssignment.countDocuments({
      user: userId,
      status: { $in: ["completed", "archived", "expired"] },
    }),
  ]);

  return { items: items.map((a) => formatAssignment(a, { level })), total, page, limit };
}

async function getMissionById(userId, assignmentId, { level = null } = {}) {
  const assignment = await MissionAssignment.findOne({ _id: assignmentId, user: userId }).lean();
  if (!assignment) throw new ApiError(404, "Mission not found", "MISSION_NOT_FOUND");
  return formatAssignment(assignment, { level });
}

async function getMissionStats(userId) {
  const [completed, active, archived] = await Promise.all([
    MissionAssignment.countDocuments({ user: userId, status: "completed" }),
    // Running only: a suggestion the trader has not started is not "active".
    MissionAssignment.countDocuments({ user: userId, status: { $in: ["accepted", "active"] } }),
    MissionAssignment.countDocuments({ user: userId, status: "archived" }),
  ]);

  const recentCompleted = await MissionAssignment.find({ user: userId, status: "completed" })
    .sort({ completedAt: -1 })
    .limit(5)
    .lean();

  const categoryBreakdown = await MissionAssignment.aggregate([
    // toObjectId: aggregation does not cast, so a cached (string) userId would
    // match nothing here while the find/countDocuments above still worked.
    { $match: { user: toObjectId(userId), status: "completed" } },
    { $group: { _id: "$missionSnapshot.category", count: { $sum: 1 } } },
  ]);

  return {
    completed,
    active,
    archived,
    recentCompleted: recentCompleted.map(formatAssignment),
    categoryBreakdown: categoryBreakdown.reduce((acc, c) => {
      acc[c._id] = c.count;
      return acc;
    }, {}),
  };
}

// ─── Expiry sweep (called by cron) ───────────────────────────────────────────

async function expireOldMissions() {
  const now = new Date();
  const result = await MissionAssignment.updateMany(
    {
      status: { $in: ["available", "accepted", "active"] },
      expiresAt: { $lt: now },
    },
    { $set: { status: "expired" } }
  );
  if (result.modifiedCount > 0) {
    logger.info("[Mission] Expired missions", { count: result.modifiedCount });
  }
  return result.modifiedCount;
}

// ─── Admin analytics ─────────────────────────────────────────────────────────

async function getAdminAnalytics() {
  const [statusBreakdown, categoryBreakdown, completionRate] = await Promise.all([
    MissionAssignment.aggregate([
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    MissionAssignment.aggregate([
      { $group: { _id: "$missionSnapshot.category", count: { $sum: 1 }, completed: { $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] } } } },
    ]),
    MissionAssignment.aggregate([
      { $group: { _id: null, total: { $sum: 1 }, completed: { $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] } }, archived: { $sum: { $cond: [{ $eq: ["$status", "archived"] }, 1, 0] } } } },
    ]),
  ]);

  const totals = completionRate[0] || { total: 0, completed: 0, archived: 0 };
  return {
    statusBreakdown: statusBreakdown.reduce((acc, s) => { acc[s._id] = s.count; return acc; }, {}),
    categoryBreakdown,
    totalAssigned: totals.total,
    completionRate: totals.total ? Math.round((totals.completed / totals.total) * 100) : 0,
    dropOffRate: totals.total ? Math.round((totals.archived / totals.total) * 100) : 0,
  };
}

// ─── Seed ────────────────────────────────────────────────────────────────────

// Has this server seen every built-in mission in the database?
let seedComplete = false;
let seeding = null;
let lastSeedAt = 0;
const SEED_RETRY_MS = 60 * 1000;

/**
 * Add the built-in missions that are missing. Each one on its own, so one
 * failure never costs the rest. Only built-in missions count as "there"
 * (ownerUser null): a trader's own mission may have the same name. Existing
 * ones are never changed, so a mission an admin switched off stays off.
 */
async function seedMissionTemplates() {
  const { MISSION_TEMPLATES } = require("../data/missionTemplates");
  lastSeedAt = Date.now();
  let seeded = 0;
  const failed = [];
  for (const tpl of MISSION_TEMPLATES) {
    try {
      const result = await MissionTemplate.updateOne(
        { name: tpl.name, ownerUser: null },
        { $setOnInsert: tpl },
        { upsert: true }
      );
      seeded += result.upsertedCount || 0;
    } catch (err) {
      failed.push(tpl.name);
      logger.warn("[Mission] Could not seed a mission", { mission: tpl.name, err: err.message });
    }
  }
  seedComplete = failed.length === 0;
  await refreshMissionCatalog();
  if (seeded > 0) logger.info("[Mission] Seeded mission templates", { count: seeded });
  return seeded;
}

// Startup may have failed part way (database hiccup): finish it when someone
// opens the list, at most once a minute, and never fail the list over it.
async function ensureSeeded() {
  if (seedComplete || (!seeding && lastSeedAt && Date.now() - lastSeedAt < SEED_RETRY_MS)) return;
  seeding = seeding || seedMissionTemplates().finally(() => { seeding = null; });
  await seeding.catch(() => {});
}

module.exports = {
  // Helpers
  buildSnapshot,
  progressPercent,
  formatAssignment,
  // Templates
  getAllTemplates,
  getTemplateById,
  createTemplate,
  updateTemplate,
  deactivateTemplate,
  // Tiers
  resolveMissionLevel,
  createCustomMission,
  // Assignment lifecycle
  assignMission,
  acceptMission,
  startFromTemplate,
  archiveMission,
  completeMission,
  // Queries
  getActiveMissions,
  getMissionHistory,
  getMissionById,
  getMissionStats,
  // Maintenance
  expireOldMissions,
  // Admin
  getAdminAnalytics,
  // Seed
  seedMissionTemplates,
  // Exposed for tests only.
  _test: { resetSeedState: () => { seedComplete = false; seeding = null; lastSeedAt = 0; } },
  // Constants
  MAX_ACTIVE_MISSIONS,
};
