"use client";

// PDF report export (build-plan job 26, Elite). Captures a report area as it
// looks on screen, cuts it into A4 pages with a header and page numbers, and
// hands the PDF to the user: a download on the web, the system share sheet in
// the Android / iOS app (WhatsApp, Mail, Files). Made on the device — no
// server, no AI.

import { getFontEmbedCSS, toCanvas } from "html-to-image";
import { a4HeightFor, buildImagePdf, pdfFilename, safePixelRatio, slicePlan } from "./imagePdf.mjs";

const PAGE_WIDTH = 1240; // px per page image (A4 at ~150 dpi)
const HEADER = 90;
const FOOTER = 50;
const JPEG_QUALITY = 0.88;
const PAGE_PIXEL_RATIO = 2; // 794 px page → 1588 px, ~190 dpi
const PAGE_JPEG_QUALITY = 0.92; // small text on dark shows JPEG noise sooner

function isNativeApp() {
  return typeof window !== "undefined" && Boolean(window.Capacitor?.isNativePlatform?.());
}

function pageBackground(node) {
  const pick = (el) => {
    const c = el ? getComputedStyle(el).backgroundColor : "";
    return c && c !== "rgba(0, 0, 0, 0)" && c !== "transparent" ? c : null;
  };
  return pick(node) || pick(document.body) || "#FFFFFF";
}

function textColorFor(background) {
  const m = String(background).match(/\d+(\.\d+)?/g);
  if (!m) return "#0F1923";
  const [r, g, b] = m.map(Number);
  return 0.299 * r + 0.587 * g + 0.114 * b > 140 ? "#0F1923" : "#F1F5F9";
}

function dataUrlToBytes(dataUrl) {
  const base64 = dataUrl.split(",")[1] || "";
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes) {
  let bin = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  return btoa(bin);
}

/** Capture `node` and build the PDF bytes. */
export async function makeReportPdf(node, { title = "Report", subtitle = "" } = {}) {
  if (!node) throw new Error("Report not ready");
  if (document.fonts?.ready) {
    try { await document.fonts.ready; } catch { /* non-fatal */ }
  }
  const background = pageBackground(node);
  const ink = textColorFor(background);
  const rect = node.getBoundingClientRect();
  const ratio = Math.min(safePixelRatio(rect.width, node.scrollHeight), PAGE_WIDTH / Math.max(1, rect.width));
  // Anything marked data-pdf-ignore (the Download PDF button itself) stays out.
  const shot = await toCanvas(node, {
    pixelRatio: ratio,
    backgroundColor: background,
    cacheBust: true,
    filter: (el) => !(el?.dataset && el.dataset.pdfIgnore !== undefined),
  });

  // Scale the capture to the page width.
  const scale = PAGE_WIDTH / shot.width;
  const contentHeight = Math.round(shot.height * scale);
  const pageHeight = a4HeightFor(PAGE_WIDTH);
  const slices = slicePlan(contentHeight, pageHeight - HEADER - FOOTER, pageHeight - FOOTER);
  const pages = [];

  slices.forEach((slice, i) => {
    const canvas = document.createElement("canvas");
    canvas.width = PAGE_WIDTH;
    canvas.height = pageHeight;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const top = i === 0 ? HEADER : 0;
    if (i === 0) {
      ctx.fillStyle = ink;
      ctx.font = "700 30px Inter, Arial, sans-serif";
      ctx.fillText(`Edgecipline · ${title}`, 40, 50);
      if (subtitle) {
        ctx.globalAlpha = 0.7;
        ctx.font = "500 20px Inter, Arial, sans-serif";
        ctx.fillText(subtitle, 40, 78);
        ctx.globalAlpha = 1;
      }
    }
    ctx.drawImage(shot, 0, slice.y / scale, shot.width, slice.height / scale, 0, top, PAGE_WIDTH, slice.height);
    ctx.globalAlpha = 0.6;
    ctx.fillStyle = ink;
    ctx.font = "500 18px Inter, Arial, sans-serif";
    ctx.fillText(`Page ${i + 1} of ${slices.length} · edgecipline.com`, 40, pageHeight - 20);
    ctx.globalAlpha = 1;
    pages.push({ bytes: dataUrlToBytes(canvas.toDataURL("image/jpeg", JPEG_QUALITY)), width: PAGE_WIDTH, height: pageHeight });
  });

  return buildImagePdf(pages);
}

/**
 * Build the PDF from ready-made A4 page elements, one picture per page. One
 * small canvas at a time keeps phones under their canvas limit.
 */
export async function makePagesPdf(pageNodes, { pixelRatio = PAGE_PIXEL_RATIO } = {}) {
  if (!pageNodes?.length) throw new Error("Report not ready");
  // Read the fonts once; otherwise every page downloads and embeds them again.
  // (No `preferredFontFormat`: html-to-image 1.11 then skips every other face.)
  const fontEmbedCSS = await getFontEmbedCSS(pageNodes[0]);
  const pages = [];
  for (const node of pageNodes) {
    const canvas = await toCanvas(node, { pixelRatio, fontEmbedCSS });
    pages.push({ bytes: dataUrlToBytes(canvas.toDataURL("image/jpeg", PAGE_JPEG_QUALITY)), width: canvas.width, height: canvas.height });
    canvas.width = 0; // free the memory now, not at the next GC
    canvas.height = 0;
  }
  return buildImagePdf(pages);
}

/** Give the PDF to the user. Returns "shared" | "downloaded". */
export async function savePdf(bytes, filename) {
  if (isNativeApp()) {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([
      import("@capacitor/filesystem"),
      import("@capacitor/share"),
    ]);
    // cache/images/ is the folder Android's FileProvider exposes.
    const written = await Filesystem.writeFile({
      path: `images/${filename}`,
      data: bytesToBase64(bytes),
      directory: Directory.Cache,
      recursive: true,
    });
    await Share.share({ title: filename, files: [written.uri], dialogTitle: "Save or send your report" });
    return "shared";
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return "downloaded";
}

export async function exportReportPdf(node, { kind, title, subtitle, date } = {}) {
  const bytes = await makeReportPdf(node, { title, subtitle });
  return savePdf(bytes, pdfFilename(kind || title, date));
}
