// Text for the "P&L without mistakes" card (Pro hero feature, Strategy PDF
// Section 3): "Without Revenge trades you'd be +$12,900, not −$2,100."
// Pure, so it runs under `node --test`. `data` is `psychologyCost.withoutMistakes`
// from GET /analytics/psychology-cost: full numbers on Pro/Elite, or a locked
// teaser `{ locked, hasData, cause, upgradeTier }` with no numbers below Pro.

export function signedMoney(value, prefix = "$") {
  const v = Number(value) || 0;
  const abs = Math.abs(v);
  const digits = abs >= 100 ? 0 : 2;
  const text = abs.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${v < 0 ? "−" : "+"}${prefix}${text}`;
}

export function causeLabel(cause) {
  if (!cause?.name && !cause?.cause) return "these mistakes";
  const name = cause.name || cause.cause;
  if (cause.type === "rule") return `breaking "${name}"`;
  if (cause.type === "mistake") return `"${name}" mistakes`;
  return `${name} trades`;
}

export function withoutMistakesView(data, prefix = "$") {
  if (!data || typeof data !== "object") return null;

  if (data.locked) {
    return {
      state: "locked",
      title: data.hasData && data.cause
        ? `See what ${data.cause} trades really cost you`
        : "See your P&L without mistakes",
      text: "Pro shows what your P&L would be without revenge, FOMO and broken rules.",
      cta: "Unlock with Pro",
      // A fake figure to sit behind the blur. The real one is never sent.
      placeholder: `${signedMoney(18400, prefix)}`,
    };
  }

  if (data.insufficient || !data.headline) {
    return {
      state: "empty",
      text: "Tag your emotions and mistakes on a few more trades to see what they cost you.",
    };
  }

  const top = data.causes?.[0] || { type: data.headline.type, name: data.headline.cause };
  return {
    state: "full",
    headline: `Without ${causeLabel(top)} you'd be ${signedMoney(data.headline.withoutPnL, prefix)}, not ${signedMoney(data.headline.actualPnL, prefix)}.`,
    others: (data.causes || []).slice(1, 3).map((c) => ({
      key: `${c.type}:${c.name}`,
      text: `Without ${causeLabel(c)}: ${signedMoney(c.withoutPnL, prefix)}`,
      saved: `${signedMoney(c.difference, prefix)} better`,
    })),
    allLine: `Without all mistakes (${data.mistakeTrades} trade${data.mistakeTrades === 1 ? "" : "s"}): ${signedMoney(data.withoutAllMistakesPnL, prefix)}`,
  };
}
