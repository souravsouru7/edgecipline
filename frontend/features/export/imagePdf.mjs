// A tiny PDF writer for image pages (build-plan job 26: PDF report export).
// Pure and dependency-free, for `node --test`.
//
// Each page is one JPEG (DCTDecode — PDF viewers decode JPEG natively, so the
// bytes go in unchanged) drawn full-width on an A4 page from the top. The
// file is plain PDF 1.4 with an exact cross-reference table, so every reader
// (Chrome, Edge, Acrobat, iOS/Android previews, WhatsApp) opens it.

export const A4 = Object.freeze({ width: 595.28, height: 841.89 });

const enc = new TextEncoder();

function concat(chunks) {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/**
 * @param {Array<{ bytes: Uint8Array, width: number, height: number }>} pages
 *   JPEG bytes and pixel size of each page image
 * @returns {Uint8Array} the PDF file
 */
export function buildImagePdf(pages) {
  if (!Array.isArray(pages) || pages.length === 0) throw new Error("A PDF needs at least one page");
  const chunks = [];
  const offsets = []; // offsets[objectNumber] = byte offset
  let length = 0;
  const push = (data) => {
    const bytes = typeof data === "string" ? enc.encode(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  };
  const startObject = (num) => {
    offsets[num] = length;
    push(`${num} 0 obj\n`);
  };

  // Header + a binary comment line so tools treat the file as binary.
  push("%PDF-1.4\n");
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  // Objects: 1 catalog, 2 pages, then per page: page, content, image.
  const pageNums = pages.map((_, i) => 3 + i * 3);

  startObject(1);
  push("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  startObject(2);
  push(`<< /Type /Pages /Kids [${pageNums.map((n) => `${n} 0 R`).join(" ")}] /Count ${pages.length} >>\nendobj\n`);

  pages.forEach((page, i) => {
    const pageNum = pageNums[i];
    const contentNum = pageNum + 1;
    const imageNum = pageNum + 2;
    const w = Math.max(1, Math.round(page.width));
    const h = Math.max(1, Math.round(page.height));
    // Full width; height keeps the image's shape, never taller than the page.
    const drawW = A4.width;
    const drawH = Math.min(A4.height, (A4.width * h) / w);
    const y = A4.height - drawH;
    const content = `q ${fmt(drawW)} 0 0 ${fmt(drawH)} 0 ${fmt(y)} cm /Im${i} Do Q`;

    startObject(pageNum);
    push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmt(A4.width)} ${fmt(A4.height)}] `
      + `/Resources << /XObject << /Im${i} ${imageNum} 0 R >> >> /Contents ${contentNum} 0 R >>\nendobj\n`
    );
    startObject(contentNum);
    push(`<< /Length ${enc.encode(content).length} >>\nstream\n${content}\nendstream\nendobj\n`);
    startObject(imageNum);
    push(
      `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB `
      + `/BitsPerComponent 8 /Filter /DCTDecode /Length ${page.bytes.length} >>\nstream\n`
    );
    push(page.bytes);
    push("\nendstream\nendobj\n");
  });

  const objectCount = 2 + pages.length * 3;
  const xrefAt = length;
  push(`xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`);
  for (let n = 1; n <= objectCount; n += 1) push(`${String(offsets[n]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${objectCount + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);
  return concat(chunks);
}

/**
 * Cut a tall capture into page slices.
 * @param {number} totalHeight  capture height (px)
 * @param {number} firstHeight  room on page 1 (after the header band)
 * @param {number} otherHeight  room on the following pages
 * @returns {Array<{ y: number, height: number }>}
 */
export function slicePlan(totalHeight, firstHeight, otherHeight = firstHeight) {
  const total = Math.max(0, Math.floor(totalHeight));
  if (total === 0 || !(firstHeight > 0) || !(otherHeight > 0)) return [];
  const slices = [];
  let y = 0;
  while (y < total) {
    const room = Math.floor(slices.length === 0 ? firstHeight : otherHeight);
    const height = Math.min(room, total - y);
    slices.push({ y, height });
    y += height;
  }
  return slices;
}

/** Height (px) of one A4 page for a capture `width` px wide. */
export function a4HeightFor(width) {
  return Math.floor((width * A4.height) / A4.width);
}

/** "edgecipline-weekly-report-2026-11-24.pdf" */
export function pdfFilename(kind, date = new Date()) {
  const day = (date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date()).toISOString().slice(0, 10);
  const slug = String(kind || "report").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "report";
  return `edgecipline-${slug}-${day}.pdf`;
}

/** Pixel ratio that keeps a capture under the phone canvas limit. */
export function safePixelRatio(width, height, { max = 2, maxPixels = 12_000_000 } = {}) {
  const area = Math.max(1, width) * Math.max(1, height);
  return Math.max(0.5, Math.min(max, Math.sqrt(maxPixels / area)));
}
