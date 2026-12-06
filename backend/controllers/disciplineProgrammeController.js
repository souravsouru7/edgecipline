"use strict";

// 30-Day Discipline Programme (build-plan job 27, Elite).
//   GET  /api/missions/programme        -> status (advances weeks lazily)
//   POST /api/missions/programme/start
//   POST /api/missions/programme/leave

const asyncHandler = require("../utils/asyncHandler");
const { success } = require("../utils/apiResponse");
const programme = require("../services/disciplineProgrammeService");

exports.getProgramme = asyncHandler(async (req, res) => {
  success(res, await programme.getStatus(req.user));
});

exports.startProgramme = asyncHandler(async (req, res) => {
  success(res, await programme.start(req.user), { message: "Programme started", statusCode: 201 });
});

exports.leaveProgramme = asyncHandler(async (req, res) => {
  success(res, await programme.leave(req.user), { message: "Programme left" });
});
