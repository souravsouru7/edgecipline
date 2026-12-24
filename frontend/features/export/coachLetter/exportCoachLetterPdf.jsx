"use client";

// Makes the Coach Letter PDF. One page for a normal letter; a very long one
// carries on to a second. Loaded on click (dynamic import).

import { greeting } from "@/features/coach-letter/letterView.mjs";
import { savePdf } from "../reportPdf";
import { heightOf, renderPdf } from "../pdfKit/renderPdf";
import CoachLetterPdfPages from "./CoachLetterPdfPages";
import { letterBlocks, letterCards, packLetter } from "./letterReport.mjs";

/**
 * @param {object} data  GET /reports/coach-letter, status "ready"
 * @returns {Promise<"shared" | "downloaded">}
 */
export async function exportCoachLetterPdf(data) {
  const blocks = letterBlocks({ greeting: greeting(data.greetingName), letter: data.letter, stats: data.stats });
  const cards = letterCards(data.stats);
  const report = (pages) => <CoachLetterPdfPages pages={pages} cards={cards} monthLabel={data.monthLabel} name={data.greetingName} />;

  const bytes = await renderPdf(report([blocks]), ({ host, render }) => {
    const body = host.querySelector("[data-pdf-body]").getBoundingClientRect();
    const letter = host.querySelector("[data-pdf-letter]");
    const nodes = [...letter.querySelectorAll("[data-pdf-block]")];
    const gap = parseFloat(getComputedStyle(letter).rowGap) || 0;
    // Everything in the letter card that is not a block or a gap: its padding and border.
    const frame = heightOf(letter) - nodes.reduce((sum, n) => sum + heightOf(n), 0) - gap * (nodes.length - 1);
    const firstRoom = body.bottom - letter.getBoundingClientRect().top - frame;
    const pages = packLetter(nodes.map(heightOf), firstRoom, body.height - frame, gap);
    render(report(pages.map((page) => page.map((n) => blocks[n]))));
  });
  return savePdf(bytes, `edgecipline-coach-letter-${data.month}.pdf`);
}
