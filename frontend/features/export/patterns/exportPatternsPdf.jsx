"use client";

// Makes the Patterns PDF: measures each section, puts whole sections on A4
// pages and saves the file. Loaded on click (dynamic import), so the page
// itself stays light.

import { buildPatternInterpretation } from "@/features/analytics/utils/patternInterpretation.mjs";
import { pdfFilename } from "../imagePdf.mjs";
import { savePdf } from "../reportPdf";
import { SECTION_GAP, heightOf, renderPdf } from "../pdfKit/renderPdf";
import PatternsPdfPages from "./PatternsPdfPages";
import { MARKETS, buildPatternsReport, packPages, splitSection } from "./patternsReport.mjs";

const MAX_SPLITS = 20;

/** Lay the report out; returns sections per page. */
function layoutSections(sections, draw, host) {
  let list = sections;
  for (let i = 0; i < MAX_SPLITS; i += 1) {
    draw([list]);
    const room = heightOf(host.querySelector("[data-pdf-body]"));
    const nodes = [...host.querySelectorAll("[data-pdf-section]")];
    const heights = nodes.map(heightOf);
    const tooTall = heights.findIndex((h) => h > room);
    const parts = tooTall < 0
      ? null
      : splitSection(list[tooTall], heights[tooTall] - room, [...nodes[tooTall].querySelectorAll("[data-pdf-row]")].map(heightOf));
    if (!parts || parts.length === 1) {
      const pages = packPages(heights, room, SECTION_GAP).map((page) => page.map((n) => list[n]));
      // The closing logo card is not worth a sheet of its own.
      return pages.filter((page, n) => n === 0 || page.some((s) => !s.optional));
    }
    list = [...list.slice(0, tooTall), ...parts, ...list.slice(tooTall + 1)];
  }
  return list.map((s) => [s]);
}

/** Returns "shared" | "downloaded", like exportReportPdf. */
export async function exportPatternsPdf(patterns, { date = new Date() } = {}) {
  const market = patterns?.marketType === "Indian_Market" ? "indian" : "forex";
  const currency = MARKETS[market].currency;
  const sections = buildPatternsReport(patterns, { market, interpretation: buildPatternInterpretation(patterns, currency) || [] });
  if (!sections.length) throw new Error("Not enough trades for a Patterns report");

  const day = date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const report = (pages) => <PatternsPdfPages pages={pages} market={market} date={day} />;
  const bytes = await renderPdf(report([sections]), ({ host, render }) => {
    const draw = (pages) => render(report(pages));
    draw(layoutSections(sections, draw, host));
  });
  return savePdf(bytes, pdfFilename(`${market}-analytics-patterns`, date));
}
