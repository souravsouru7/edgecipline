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

export function plainWords(text) {
  if (!text || typeof text !== "string") return text;
  return text
    // `anyCamelCase` in code formatting -> plain words, without the backticks.
    .replace(/`([A-Za-z][A-Za-z0-9]*)`/g, (m, w) => KNOWN[w] || (isCamel(w) ? spaced(w) : w))
    // Bare known keys ("your setupScore of 50"); whole words only.
    .replace(/\b([a-z]+[A-Z][A-Za-z0-9]*)\b/g, (m, w) => KNOWN[w] || m);
}
