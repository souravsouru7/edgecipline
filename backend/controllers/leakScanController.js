"use strict";

// Free AI Leak Scan (build-plan job 13).
//   GET  /api/leak-scan  -> { scan | null, scans: { [market]: scan }, quota }
//   POST /api/leak-scan  multipart: images[] (max LEAK_SCAN.maxImages), marketType
// Any signed-up user (protect). Rules: config/entitlements.js LEAK_SCAN;
// scans per tier: limits.leakScan in the same file.

const asyncHandler = require("../utils/asyncHandler");
const { getLatest, runLeakScan } = require("../services/leakScanService");

exports.getLeakScan = asyncHandler(async (req, res) => {
  res.json(await getLatest(req.user));
});

exports.createLeakScan = asyncHandler(async (req, res) => {
  const out = await runLeakScan({
    user: req.user,
    marketType: req.body?.marketType,
    images: req.memoryImages,
  });
  res.status(201).json(out);
});
