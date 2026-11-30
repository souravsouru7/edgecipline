"use strict";

// Mentor Share (build-plan job 29, Elite).
//   Owner (protect): GET / (list), POST / (create), DELETE /:id (revoke)
//   Public:          GET /view?t=TOKEN  — read-only shared view, no login

const asyncHandler = require("../utils/asyncHandler");
const mentorShare = require("../services/mentorShareService");

exports.listLinks = asyncHandler(async (req, res) => {
  res.json(await mentorShare.listLinks(req.user));
});

exports.createLink = asyncHandler(async (req, res) => {
  res.status(201).json(await mentorShare.createLink(req.user, req.body || {}));
});

exports.revokeLink = asyncHandler(async (req, res) => {
  res.json(await mentorShare.revokeLink(req.user, req.params.id));
});

exports.viewShared = asyncHandler(async (req, res) => {
  // A shared journal must never be cached, indexed, or leak its link onward.
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.json(await mentorShare.viewByToken(req.query?.t));
});
