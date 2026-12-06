import test from "node:test";
import assert from "node:assert/strict";
import { A4, a4HeightFor, buildImagePdf, pdfFilename, safePixelRatio, slicePlan } from "./imagePdf.mjs";

// A minimal JPEG-looking payload (the writer copies bytes as-is).
const jpeg = (n) => new Uint8Array([0xff, 0xd8, ...Array.from({ length: n }, (_, i) => i % 256), 0xff, 0xd9]);
const latin1 = (bytes) => Array.from(bytes, (b) => String.fromCharCode(b)).join("");

test("valid PDF: header, trailer, page count", () => {
  const pdf = buildImagePdf([{ bytes: jpeg(50), width: 1000, height: 1414 }, { bytes: jpeg(20), width: 1000, height: 600 }]);
  const text = latin1(pdf);
  assert.ok(text.startsWith("%PDF-1.4\n"));
  assert.ok(text.endsWith("%%EOF\n"));
  assert.match(text, /\/Type \/Pages \/Kids \[3 0 R 6 0 R\] \/Count 2/);
  assert.equal((text.match(/\/Type \/Page /g) || []).length, 2);
  assert.match(text, /\/Width 1000 \/Height 1414/);
  assert.match(text, /\/Filter \/DCTDecode \/Length 54/);
});

test("every xref offset points at its object", () => {
  const pdf = buildImagePdf([{ bytes: jpeg(300), width: 800, height: 900 }, { bytes: jpeg(10), width: 800, height: 100 }, { bytes: jpeg(5), width: 800, height: 1131 }]);
  const text = latin1(pdf);
  const xrefAt = Number(text.match(/startxref\n(\d+)\n%%EOF/)[1]);
  assert.ok(text.slice(xrefAt).startsWith("xref\n0 12\n"));
  const rows = text.slice(xrefAt).split("\n").slice(3, 3 + 11);
  rows.forEach((row, i) => {
    const offset = Number(row.slice(0, 10));
    assert.ok(text.slice(offset).startsWith(`${i + 1} 0 obj\n`), `object ${i + 1}`);
  });
});

test("image drawn full width from the top, never taller than A4", () => {
  const short = latin1(buildImagePdf([{ bytes: jpeg(1), width: 1000, height: 500 }]));
  assert.match(short, /q 595\.28 0 0 297\.64 0 544\.25 cm \/Im0 Do Q/);
  const tall = latin1(buildImagePdf([{ bytes: jpeg(1), width: 100, height: 1000 }]));
  assert.match(tall, /q 595\.28 0 0 841\.89 0 0 cm/);
});

test("no pages is an error", () => {
  assert.throws(() => buildImagePdf([]), /at least one page/);
});

test("slicing: exact fit, remainder, first page shorter, single page", () => {
  assert.deepEqual(slicePlan(2000, 1000), [{ y: 0, height: 1000 }, { y: 1000, height: 1000 }]);
  assert.deepEqual(slicePlan(2500, 1000), [{ y: 0, height: 1000 }, { y: 1000, height: 1000 }, { y: 2000, height: 500 }]);
  assert.deepEqual(slicePlan(1500, 900, 1000), [{ y: 0, height: 900 }, { y: 900, height: 600 }]);
  assert.deepEqual(slicePlan(300, 1000), [{ y: 0, height: 300 }]);
  assert.deepEqual(slicePlan(0, 1000), []);
});

test("helpers", () => {
  assert.equal(a4HeightFor(A4.width), Math.floor(A4.height));
  assert.equal(pdfFilename("Weekly report", new Date("2026-11-24T10:00:00Z")), "edgecipline-weekly-report-2026-11-24.pdf");
  assert.equal(pdfFilename("", new Date("2026-11-24T10:00:00Z")), "edgecipline-report-2026-11-24.pdf");
  assert.equal(safePixelRatio(1000, 1000), 2);
  assert.ok(safePixelRatio(1000, 20000) < 1);
  assert.equal(safePixelRatio(10, 10 ** 9), 0.5);
});
