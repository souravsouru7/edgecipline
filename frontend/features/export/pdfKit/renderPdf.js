"use client";

// Draws a designed PDF off screen and photographs its pages. The caller gets
// `render` (draw this element now) and `host` (measure it) and leaves the
// finished pages in the host.

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { makePagesPdf } from "../reportPdf";

export const SECTION_GAP = 12; // = gap of .ec-pdf__body

export const heightOf = (el) => el.getBoundingClientRect().height;

async function assetsReady(host) {
  if (document.fonts?.load) {
    // Inter may not be loaded in every weight yet; measuring needs it.
    await Promise.all([400, 500, 600, 700].map((w) => document.fonts.load(`${w} 13px Inter`))).catch(() => {});
  }
  await Promise.all([...host.querySelectorAll("img")].map((img) => img.decode().catch(() => {})));
}

const SVG_STYLES = ["fill", "stroke", "stroke-width", "stroke-dasharray", "stroke-linejoin", "paint-order", "font-family", "font-size", "font-weight"];

// html-to-image copies an <svg> without the CSS of what is inside it, so the
// charts would come out black. Write those styles on the elements first.
function inlineSvgStyles(host) {
  for (const el of host.querySelectorAll("svg *")) {
    const computed = getComputedStyle(el);
    for (const name of SVG_STYLES) el.style.setProperty(name, computed.getPropertyValue(name));
  }
}

/**
 * @param {React.ReactElement} first  the whole report, for the first measure
 * @param {(tools: { host: HTMLElement, render: Function }) => void} layout
 *   measures and renders the final pages
 * @returns {Promise<Uint8Array>} the PDF file
 */
export async function renderPdf(first, layout) {
  const host = document.createElement("div");
  host.className = "ec-pdf-host";
  host.setAttribute("aria-hidden", "true");
  document.body.appendChild(host);
  const root = createRoot(host);
  const render = (element) => flushSync(() => root.render(element));
  try {
    render(first);
    await assetsReady(host);
    layout({ host, render });
    await assetsReady(host);
    inlineSvgStyles(host);
    return await makePagesPdf([...host.querySelectorAll("[data-pdf-page]")]);
  } finally {
    root.unmount();
    host.remove();
  }
}
