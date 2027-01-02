// Safety net for Coach answers: the AI reads a JSON context and sometimes
// repeats its keys ("`setupScore` below 80"). Traders should only ever see
// plain words. Pure, for `node --test`; applied to assistant text before it
// is rendered (streaming included, so it must be safe on partial text).

const KNOWN = Object.freeze({
  setupScore: "setup score",
  setupRules: "setup rules",
  brokeRules: "rules you broke",
  topBrokenRules: "rules you break most",
  winRate: "win rate",
  netPnL: "net P&L",
  netPnl: "net P&L",
  grossPnL: "gross P&L",
  riskRewardRatio: "risk:reward",
  emotionalTags: "emotion tags",
  mistakeTag: "mistake tag",
  entryBasis: "reason for entry",
  followedPlan: "followed plan",
  rMultiple: "R multiple",
  tradeQuality: "trade quality",
  wouldRetake: "would retake",
  lotSize: "lot size",
  tradeDate: "trade date",
});

// "fooBarBaz" -> "foo bar baz"; leaves anything that is not camelCase alone.
function spaced(word) {
  return word.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
}

const isCamel = (w) => /^[a-z]+[A-Z][A-Za-z0-9]*$/.test(w);

// "-₹13512.00" -> "−₹13,512". The sign stays glued to its amount (word joiner),
// so a line never ends in a lone minus. "₹100-₹200" keeps its dash.
export function tidyMoney(text) {
  if (!text || typeof text !== "string") return text;
  return text.replace(/([-−+])?([₹$])(\d[\d,]*)(\.\d+)?/g, (m, sign, symbol, whole, cents, at, all) => {
    const digits = whole.replace(/,/g, "");
    const comma = whole.endsWith(",") ? "," : "";
    const amount = Number(digits).toLocaleString(symbol === "₹" ? "en-IN" : "en-US");
    const rest = cents && Number(cents) > 0 ? cents : "";
    const isRange = sign && at > 0 && /[\w)]/.test(all[at - 1]);
    const lead = !sign ? "" : isRange ? sign : `${sign === "+" ? "+" : "−"}\u2060`;
    return `${lead}${symbol}${amount}${rest}${comma}`;
  });
}

// One plain line for lists: no markdown marks.
export function plainLine(text) {
  return tidyMoney(plainWords(String(text || "").replace(/\*\*|__|^#+\s*/g, "")));
}

export function plainWords(text) {
  if (!text || typeof text !== "string") return text;
  return tidyMoney(text)
    // `anyCamelCase` in code formatting -> plain words, without the backticks.
    .replace(/`([A-Za-z][A-Za-z0-9]*)`/g, (m, w) => KNOWN[w] || (isCamel(w) ? spaced(w) : w))
    // Bare known keys ("your setupScore of 50"); whole words only.
    .replace(/\b([a-z]+[A-Z][A-Za-z0-9]*)\b/g, (m, w) => KNOWN[w] || m);
}
