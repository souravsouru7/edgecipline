// "Needs 3 more trades" — the label for not-enough-data states. Pure, tested.
export function needsMoreLabel(have, need, unit = "trades") {
  const left = Math.max(0, Math.ceil(Number(need) - Number(have || 0)));
  const singular = unit.endsWith("s") ? unit.slice(0, -1) : unit;
  return left === 0 ? "Ready" : `Needs ${left} more ${left === 1 ? singular : unit}`;
}
