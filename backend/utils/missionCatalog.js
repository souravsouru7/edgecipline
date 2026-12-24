"use strict";

// The missions a trader can really pick from today, for the plan cards. Kept
// in memory so the Plans page never waits on the database: refreshed in the
// background when older than 5 minutes and right after an admin change. Until
// the first read, or if the database can't answer, the built-in list is used.

const { MISSION_TEMPLATES } = require("../data/missionTemplates");
const { logger } = require("./logger");

const MAX_AGE_MS = 5 * 60 * 1000;
let live = null;
let checkedAt = 0;
let refreshing = null;

async function refreshMissionCatalog() {
  checkedAt = Date.now();
  try {
    const MissionTemplate = require("../models/MissionTemplate");
    const rows = await MissionTemplate.find({ isActive: true, ownerUser: null }).select("name requiredPlan difficulty").lean();
    // No missions at all means not filled yet, not "this plan has none".
    live = rows.length ? rows : null;
  } catch (err) {
    logger.warn("[Mission] Could not refresh the mission count", { err: err.message });
  }
  return live;
}

function activeMissions() {
  const connected = require("mongoose").connection.readyState === 1;
  if (connected && !refreshing && Date.now() - checkedAt > MAX_AGE_MS) {
    refreshing = refreshMissionCatalog().finally(() => { refreshing = null; });
  }
  return live || MISSION_TEMPLATES;
}

module.exports = {
  activeMissions,
  refreshMissionCatalog,
  _test: { reset: () => { live = null; checkedAt = 0; refreshing = null; } },
};
