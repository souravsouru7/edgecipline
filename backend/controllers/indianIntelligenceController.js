const ApiError = require("../utils/ApiError");
const asyncHandler = require("../utils/asyncHandler");
const {
  getIndianIntelligenceSummary,
  normalizeInstrumentType,
} = require("../services/indianIntelligenceService");
const { featureLevel, requiredTierFor } = require("../services/entitlementService");

// Free and Starter get the overview: top 3 strengths and top 3 leaks, the same
// as Forex basic patterns / psychology cost / DNA. Pro and up get the full list.
const BASIC_LIMIT = 3;

function shapeForPlan(user, summary) {
  if (!summary || featureLevel(user, "patterns") !== "basic") return summary;
  const allStrengths = summary.strengths || [];
  const allLeaks = summary.leaks || [];
  const strengths = allStrengths.slice(0, BASIC_LIMIT);
  const leaks = allLeaks.slice(0, BASIC_LIMIT);
  return {
    ...summary,
    strengths,
    leaks,
    guardrails: (summary.guardrails || []).filter((g) => leaks.some((l) => l.id === g.sourceInsightId)),
    tierLimits: {
      feature: "patterns",
      level: "basic",
      nextLevel: "advanced",
      upgradeTier: requiredTierFor("patterns", "advanced"),
      hiddenCount: allStrengths.length + allLeaks.length - strengths.length - leaks.length,
    },
  };
}

const getSummary = asyncHandler(async (req, res) => {
  let instrumentType;
  try {
    instrumentType = normalizeInstrumentType(req.query.instrumentType || "ALL");
  } catch (_error) {
    throw new ApiError(
      400,
      "instrumentType must be ALL, OPTION, or EQUITY",
      "INVALID_INDIAN_INSTRUMENT"
    );
  }

  const summary = await getIndianIntelligenceSummary({
    userId: req.user._id,
    instrumentType,
  });
  return res.json(shapeForPlan(req.user, summary));
});

module.exports = { getSummary, shapeForPlan };
