const path = require("path");
const { pathToFileURL } = require("url");
const { spawnSync } = require("child_process");
const { buildGuideArticles, planText } = require("../../utils/guideArticles");

const tiers = { tiltGuard: "pro", coachLetter: "elite", monthlyReportCard: "starter", free: "free" };
const requiredTierFor = (feature) => tiers[feature] || "free";

describe("Help articles from the in-app guides", () => {
  let articles;
  beforeAll(() => {
    // The guides are an ES module in the frontend; Jest (CommonJS) can't
    // import() it without a flag, so a plain Node process reads it for us.
    const file = path.resolve(__dirname, "../../../frontend/features/shared/guides/featureGuides.mjs");
    const script = `import(${JSON.stringify(pathToFileURL(file).href)}).then((m) => {
      const slugs = Object.fromEntries(Object.keys(m.FEATURE_GUIDES).map((id) => [id, m.guideSlug(id)]));
      process.stdout.write(JSON.stringify({ guides: m.FEATURE_GUIDES, slugs }));
    });`;
    const out = spawnSync(process.execPath, ["-e", script], { encoding: "utf8" });
    if (out.status !== 0) throw new Error(out.stderr);
    const { guides, slugs } = JSON.parse(out.stdout);
    articles = buildGuideArticles({ FEATURE_GUIDES: guides, guideSlug: (id) => slugs[id] }, requiredTierFor);
  });

  test("one article per guide, valid slugs, within the model limits", () => {
    expect(articles).toHaveLength(18);
    const slugs = articles.map((a) => a.slug);
    expect(new Set(slugs).size).toBe(18);
    for (const a of articles) {
      expect(a.slug).toMatch(/^how-[a-z0-9]+(?:-[a-z0-9]+)*-works$/);
      expect(a.title.length).toBeLessThanOrEqual(200);
      expect(a.excerpt.length).toBeLessThanOrEqual(400);
      expect(a.tags.length).toBeLessThanOrEqual(10);
      for (const t of a.tags) expect(t.length).toBeLessThanOrEqual(40);
      expect(["trading_journal", "analytics_reports"]).toContain(a.category);
      expect(a.bodyMarkdown).toMatch(/## What it is[\s\S]*## What you do[\s\S]*## When it updates[\s\S]*## Which plan/);
    }
  });

  test("plan lines come from the server rules or the written note", () => {
    const byId = Object.fromEntries(articles.map((a) => [a.slug, a]));
    expect(byId["how-tilt-guard-works"].bodyMarkdown).toContain("Part of Pro and the plans above it.");
    expect(byId["how-coach-letter-works"].bodyMarkdown).toContain("Part of Elite");
    expect(byId["how-report-card-works"].bodyMarkdown).toContain("Part of Starter");
    expect(byId["how-streaks-works"].bodyMarkdown).toContain("Every plan.");
    expect(byId["how-log-a-trade-works"].category).toBe("trading_journal");
  });

  test("edge cases: unknown or failing plan lookup reads as every plan", () => {
    expect(planText({ feature: "x" }, () => { throw new Error("unknown"); })).toBe("Every plan.");
    expect(planText({ feature: null }, requiredTierFor)).toBe("Every plan.");
    expect(buildGuideArticles({}, requiredTierFor)).toEqual([]);
  });
});
