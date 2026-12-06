"use strict";

/**
 * Refresh backend/data/nseEquities.json from NSE's official list of listed
 * stocks (EQUITY_L.csv). The screenshot reader uses it to turn a printed
 * company name ("Hitachi Energy") into the real ticker (POWERINDIA) instead
 * of letting the AI guess one.
 *
 *   node scripts/updateNseSymbols.js            # download from NSE
 *   node scripts/updateNseSymbols.js path.csv   # use a saved copy
 *
 * Run it now and then (new listings, renames). Commit the JSON it writes.
 */

const fs = require("fs");
const path = require("path");

const SOURCE_URL = "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv";
const OUT_FILE = path.join(__dirname, "..", "data", "nseEquities.json");
// NSE lists ~2,600 stocks. Its server sometimes cuts the file off midway,
// so a short file is treated as a failed download, never written.
const MIN_ROWS = 2000;

async function download() {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(SOURCE_URL, {
        headers: { "User-Agent": "Mozilla/5.0", Accept: "text/csv,*/*" },
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (parse(text).length >= MIN_ROWS) return text;
      throw new Error("file was cut off");
    } catch (err) {
      console.warn(`Attempt ${attempt} failed: ${err.message}`);
    }
  }
  throw new Error("Could not download a complete list from NSE.");
}

// Columns: SYMBOL, NAME OF COMPANY, SERIES, ... Company names have no commas.
function parse(csv) {
  return csv
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.split(","))
    .filter((cols) => cols.length >= 3 && cols[0].trim() && cols[1].trim())
    .map((cols) => [cols[0].trim().toUpperCase(), cols[1].trim()]);
}

async function main() {
  const fromFile = process.argv[2];
  const csv = fromFile ? fs.readFileSync(fromFile, "utf8") : await download();
  const rows = parse(csv);
  if (rows.length < MIN_ROWS) {
    throw new Error(`Only ${rows.length} rows; expected at least ${MIN_ROWS}. Not writing.`);
  }
  rows.sort((a, b) => a[0].localeCompare(b[0]));
  const out = {
    source: SOURCE_URL,
    updatedAt: new Date().toISOString().slice(0, 10),
    // [symbol, company name]
    stocks: rows,
  };
  fs.writeFileSync(OUT_FILE, `${JSON.stringify(out)}\n`);
  console.log(`Wrote ${rows.length} stocks to ${path.relative(process.cwd(), OUT_FILE)}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
