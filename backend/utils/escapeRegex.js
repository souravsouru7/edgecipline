"use strict";

// Escapes every non-alphanumeric character, so text a trader types
// ("EUR/USD", "GBP+", "(.*") can never act as a regex operator.
function escapeRegex(value) {
  return String(value)
    .split("")
    .map((ch) => (/[A-Za-z0-9]/.test(ch) ? ch : "\\" + ch))
    .join("");
}

module.exports = { escapeRegex };
