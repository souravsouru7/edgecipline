"use strict";

// Help Center articles built from the in-app "How it works" guides
// (frontend/features/shared/guides/featureGuides.mjs) so the two never say
// different things. Pure: the guide module and the plan lookup are passed in.

// Journal-side features file under Trading Journal; the rest under Analytics.
const JOURNAL = new Set(["logTrade", "setups", "streaks", "missions", "reflection"]);
const TIER_LABELS = Object.freeze({ starter: "Starter", pro: "Pro", elite: "Elite" });
const EXCERPT_MAX = 400;

function planText(guide, requiredTierFor) {
  if (guide.planNote) return guide.planNote;
  if (!guide.feature) return "Every plan.";
  let tier = null;
  try { tier = requiredTierFor(guide.feature, guide.level ?? true); } catch { tier = null; }
  if (!tier || tier === "free") return "Every plan.";
  return `Part of ${TIER_LABELS[tier] || tier} and the plans above it.`;
}

/**
 * @param {{ FEATURE_GUIDES: object, guideSlug: (id: string) => string }} mod
 * @param {(feature: string, level: any) => string} requiredTierFor
 * @returns {Array<object>} seed articles (same shape as seedKnowledgeBase ARTICLES)
 */
function buildGuideArticles(mod, requiredTierFor) {
  const guides = mod?.FEATURE_GUIDES || {};
  return Object.entries(guides).map(([id, g], i) => ({
    slug: mod.guideSlug(id),
    title: `How ${g.title} works`,
    excerpt: String(g.what || "").slice(0, EXCERPT_MAX),
    category: JOURNAL.has(id) ? "trading_journal" : "analytics_reports",
    order: 200 + i,
    tags: ["guide", "how it works", String(g.title).toLowerCase().slice(0, 40)],
    relatedSlugs: [],
    bodyMarkdown: [
      `## What it is`, g.what, ``,
      `## What you do`, g.youDo, ``,
      `## When it updates`, g.when, ``,
      `## Which plan`, planText(g, requiredTierFor), ``,
      `You can open this guide any time from the ⓘ next to the ${g.title} title in the app.`,
    ].join("\n"),
  }));
}

module.exports = { buildGuideArticles, planText };
