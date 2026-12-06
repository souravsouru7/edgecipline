// One list of moods, emotions, mistakes, confidence and entry basis for every
// trade form (Add, Edit, Quick log, Upload; Forex and Indian). Pure data, so
// it can be unit-tested with `node --test`.
//
// `value` is what gets saved on the trade — kept identical to what older
// forms saved, so analytics group old and new trades together. `label` is
// what the trader sees (sentence case). Emoji here are content, not icons.

export const MOODS = Object.freeze([
  { value: 1, emoji: "😰", label: "Stressed" },
  { value: 2, emoji: "😟", label: "Anxious" },
  { value: 3, emoji: "😐", label: "Neutral" },
  { value: 4, emoji: "🙂", label: "Good" },
  { value: 5, emoji: "🔥", label: "Peak" },
]);

export const EMOTIONS = Object.freeze([
  { tag: "FOMO", emoji: "😱", negative: true },
  { tag: "Revenge", emoji: "😤", negative: true },
  { tag: "Fear", emoji: "😨", negative: true },
  { tag: "Greed", emoji: "🤑", negative: true },
  { tag: "Rushed", emoji: "⚡", negative: true },
  { tag: "Frustrated", emoji: "😠", negative: true },
  { tag: "Bored", emoji: "😑", negative: true },
  { tag: "Calm", emoji: "😌", negative: false },
  { tag: "Focused", emoji: "🎯", negative: false },
  { tag: "Disciplined", emoji: "💪", negative: false },
]);

export const MISTAKE_TAGS = Object.freeze([
  { value: "Early Entry", label: "Early entry" },
  { value: "Late Entry", label: "Late entry" },
  { value: "Chased Price", label: "Chased price" },
  { value: "No stop", label: "No stop loss" },
  { value: "Sized Too Big", label: "Sized too big" },
  { value: "Overleveraged", label: "Overleveraged" },
  { value: "Overtraded", label: "Overtraded" },
  { value: "Held too long", label: "Held too long" },
  { value: "Exited early", label: "Exited early" },
  { value: "Revenge trade", label: "Revenge trade" },
  { value: "Broke Rules", label: "Broke my rules" },
  { value: "News Trade", label: "Traded the news" },
  { value: "Wrong strike", label: "Wrong strike", market: "Indian_Market", instrument: "OPTION" },
  { value: "Wrong stock", label: "Wrong stock", market: "Indian_Market", instrument: "EQUITY" },
  { value: "Other", label: "Other" },
]);

// Older saved values that mean the same thing as a value above.
export const MISTAKE_ALIASES = Object.freeze({ "No SL": "No stop" });

export const CONFIDENCE = Object.freeze([
  { value: "Low", label: "Low" },
  { value: "Medium", label: "Medium" },
  { value: "High", label: "High" },
  { value: "Overconfident", label: "Overconfident" },
]);

export const ENTRY_BASIS = Object.freeze([
  { value: "Plan", label: "My plan" },
  { value: "Emotion", label: "Emotion" },
  { value: "Impulsive", label: "Impulse" },
  { value: "Custom", label: "Something else" },
]);

/** Mistake options for a form: drops the other market's / instrument's entries. */
export function mistakeOptions({ market = "Forex", instrumentType = "OPTION" } = {}) {
  return MISTAKE_TAGS.filter((m) => {
    if (m.market && m.market !== market) return false;
    if (m.instrument && m.instrument !== instrumentType) return false;
    return true;
  });
}

/** Display label for any saved mistake value, including older free text. */
export function mistakeLabel(value) {
  if (!value) return "";
  const canonical = MISTAKE_ALIASES[value] || value;
  return MISTAKE_TAGS.find((m) => m.value === canonical)?.label || value;
}

export function moodLabel(value) {
  return MOODS.find((m) => m.value === Number(value))?.label || "";
}
