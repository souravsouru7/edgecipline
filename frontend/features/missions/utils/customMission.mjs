// Elite custom missions: the choices the form offers. Mirrors the server's
// CUSTOM_VALIDATION (backend/utils/missionTiers.js), which re-checks every
// field — this list only decides what the form shows. Pure, for `node --test`.

export const CUSTOM_TYPES = [
  { value: "stop_loss_required", label: "Set a stop-loss on every trade", unit: "trades" },
  { value: "risk_per_trade", label: "Risk at most X% per trade", unit: "trades", param: { label: "Max risk %", min: 0.25, max: 5, step: 0.25, default: 1 } },
  { value: "risk_reward_minimum", label: "Only take trades with R:R of at least X", unit: "trades", param: { label: "Min R:R", min: 0.5, max: 10, step: 0.5, default: 2 } },
  { value: "checklist_every_trade", label: "Run the pre-trade checklist", unit: "trades" },
  { value: "lesson_on_loss", label: "Write a lesson after every loss", unit: "trades" },
  { value: "no_revenge_trade", label: "No revenge trades", unit: "days" },
  { value: "no_fomo_trade", label: "No FOMO trades", unit: "days" },
  { value: "daily_reflection", label: "Write the daily reflection", unit: "days" },
  { value: "trade_logged", label: "Log every trading day", unit: "days" },
  { value: "plan_adherence", label: "Follow my plan", unit: "days" },
];

export const TARGET_BOUNDS = { trades: [3, 100], days: [3, 60] };

export function typeSpec(value) {
  return CUSTOM_TYPES.find((t) => t.value === value) || CUSTOM_TYPES[0];
}

// Same checks the server makes; returns { ok, errors, body }.
export function buildCustomMission({ name, validationType, target, threshold, streak = true }) {
  const spec = typeSpec(validationType);
  const errors = [];
  const cleanName = String(name || "").trim();
  if (cleanName.length < 3 || cleanName.length > 100) errors.push("Give it a name of 3 to 100 characters.");
  const [min, max] = TARGET_BOUNDS[spec.unit];
  const n = Number(target);
  if (!Number.isInteger(n) || n < min || n > max) errors.push(`Target must be a whole number from ${min} to ${max} ${spec.unit}.`);
  const body = {
    name: cleanName,
    validationType: spec.value,
    progressMode: spec.unit === "trades"
      ? (streak ? "consecutive_trades" : "total_trades")
      : (streak ? "consecutive_days" : "total_days"),
    target: n,
  };
  if (spec.param) {
    const t = Number(threshold);
    if (!Number.isFinite(t) || t < spec.param.min || t > spec.param.max) {
      errors.push(`${spec.param.label} must be between ${spec.param.min} and ${spec.param.max}.`);
    } else {
      body.threshold = t;
    }
  }
  return { ok: errors.length === 0, errors, body };
}
