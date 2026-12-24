// The numbers of the approved sample PDF (23 Dec 2026), in the shape
// GET /analytics/patterns returns. Test data only.

const s = (count, winRate, netPnl, confidence) => ({ count, winRate, netPnl, confidence });

const disciplined = { description: "Felt Disciplined", ...s(62, 59.7, 2306.16, "High"), module: "emotion" };
const lowConfidence = { description: "Low confidence", ...s(23, 17.4, -822.61, "Medium"), module: "confidence" };

export const samplePatterns = {
  marketType: "Forex",
  totalTrades: 115,
  insufficient: false,
  lossStreaks: {
    after1Loss: s(30, 46.7, 25.76, "High"),
    after2Losses: s(15, 26.7, -18.22, "Medium"),
    after3Losses: s(11, 45.5, 120.72, "Medium"),
    after4PlusLosses: s(9, 66.7, 544.75, "Low"),
    insight: "After 2 consecutive losses: win rate 26.7%, net P&L -18.22 (15 trades, Medium confidence).",
  },
  winStreaks: {
    after1Win: s(29, 44.8, 32.45, "Medium"),
    after2Wins: s(13, 38.5, 71.97, "Medium"),
    after3Wins: s(5, 20, -40.7, "Low"),
    after4PlusWins: null,
    overconfidenceDetected: true,
    baseWinRate: 42.6,
    insight: "After 3 consecutive wins: win rate drops to 20% (base: 42.6%) — possible overconfidence pattern.",
  },
  combinations: {
    topPositive: [
      { label: "Disciplined + medium confidence", ...s(52, 61.5, 1822.79, "High") },
      { label: "Neutral mood + Disciplined", ...s(52, 57.7, 1395.21, "High") },
      { label: "Plan entry + medium confidence", ...s(77, 53.2, 1389.22, "High") },
      { label: "Disciplined during a losing streak", ...s(20, 65, 1185.05, "Medium") },
      { label: "Disciplined with no losing streak", ...s(42, 57.1, 1121.11, "High") },
    ],
    topNegative: [
      { label: "Frustrated with no losing streak", ...s(8, 0, -559.51, "Low") },
      { label: "Rushed with no losing streak", ...s(11, 9.1, -465.66, "Medium") },
      { label: "Rushed + low confidence", ...s(7, 0, -428.11, "Low") },
      { label: "Frustrated + low confidence", ...s(7, 0, -400.47, "Low") },
      { label: "Stressed mood + Frustrated", ...s(6, 0, -343.8, "Low") },
    ],
    insight: "Most profitable combination: Disciplined + medium confidence — 61.5% win rate, net P&L +1822.79. Most dangerous combination: Frustrated with no losing streak — only 0% win rate, net P&L -559.51.",
  },
  emotions: {
    byTag: [
      { tag: "Bored", type: "negative", ...s(6, 16.7, -347.15, "Low") },
      { tag: "Disciplined", type: "positive", ...s(62, 59.7, 2306.16, "High") },
      { tag: "Rushed", type: "neutral", ...s(12, 8.3, -533.16, "Medium") },
      { tag: "Frustrated", type: "negative", ...s(11, 0, -690.54, "Medium") },
      { tag: "Fear", type: "negative", ...s(6, 33.3, -101.02, "Low") },
      { tag: "Calm", type: "positive", ...s(11, 63.6, 118.1, "Medium") },
      { tag: "Focused", type: "positive", ...s(33, 69.7, 694.19, "High") },
    ],
    insight: "Frustrated is your most dangerous emotional state: only 0% win rate, net P&L -690.54. Disciplined is your most profitable state: 59.7% win rate, net P&L +2306.16.",
  },
  confidence: {
    byRange: [
      { range: "1-3", label: "Low confidence", ...s(23, 17.4, -822.61, "Medium") },
      { range: "4-6", label: "Medium confidence", ...s(79, 51.9, 1308.68, "High") },
      { range: "7-8", label: "High confidence", ...s(12, 33.3, 240.22, "Medium") },
    ],
    insight: "Medium confidence is your sweet spot: 51.9% win rate, net P&L +$1308.68. Low confidence is your worst zone: 17.4% win rate, net P&L -$822.61.",
  },
  mood: {
    byMood: [
      { mood: 1, label: "Stressed", ...s(8, 0, -482.17, "Low") },
      { mood: 2, label: "Anxious", ...s(15, 13.3, -630.47, "Medium") },
      { mood: 3, label: "Neutral", ...s(83, 49.4, 957.73, "High") },
      { mood: 4, label: "Confident", ...s(8, 75, 930.6, "Low") },
    ],
    insight: "Neutral mood is your strongest state: 49.4% win rate, net P&L +$957.73. Anxious mood is the one to avoid: only 13.3% win rate, net P&L -$630.47.",
  },
  sessions: {
    bySessions: [
      { session: "Asia", ...s(44, 38.6, -401.67, "High") },
      { session: "London", ...s(37, 43.2, 379.72, "High") },
      { session: "London-NY Overlap", ...s(28, 46.4, 595.13, "Medium") },
      { session: "New York", ...s(6, 50, 127.51, "Low") },
    ],
    insight: "London-NY Overlap is your strongest session: 46.4% win rate, net P&L +$595.13. Asia is your weakest session: only 38.6% win rate, net P&L -$401.67.",
  },
  dayOfWeek: {
    byDay: [
      { day: "Monday", ...s(21, 38.1, -14.84, "Medium") },
      { day: "Tuesday", ...s(21, 42.9, -135.05, "Medium") },
      { day: "Wednesday", ...s(32, 34.4, -43.67, "High") },
      { day: "Thursday", ...s(23, 39.1, -239.67, "Medium") },
      { day: "Friday", ...s(17, 64.7, 1082.78, "Medium") },
    ],
    insight: "Friday is your best trading day: 64.7% win rate, net P&L +$1082.78. Avoid trading on Thursday: only 39.1% win rate, net P&L -$239.67.",
  },
  setupScore: {
    byRange: [
      { range: "0-39", label: "Weak setups (score 0-39)", ...s(7, 0, -325.43, "Low") },
      { range: "60-79", label: "Average setups (score 60-79)", ...s(8, 0, -293.6, "Low") },
      { range: "80-100", label: "Strong setups (score 80-100)", ...s(98, 50, 1487.54, "High") },
    ],
    insight: "You do best on strong setups (score 80-100): 50% win rate, net P&L +$1487.54. Weak setups (score 0-39) consistently hurt performance: net P&L -$325.43.",
  },
  ruleViolations: {
    byRule: [{ rule: "Golden entry", brokenCount: 5, totalCost: -154.48, avgCost: -30.9, confidence: "Low" }],
    insight: "Breaking \"Golden entry\" 5 times has cost you -154.48 (avg -30.9 per violation).",
  },
  rankings: {
    top5Positive: [
      disciplined,
      { description: "Disciplined + medium confidence", ...s(52, 61.5, 1822.79, "High") },
      { description: "Strong setups (score 80-100)", ...s(98, 50, 1487.54, "High") },
      { description: "Neutral mood + Disciplined", ...s(52, 57.7, 1395.21, "High") },
      { description: "Plan entry + medium confidence", ...s(77, 53.2, 1389.22, "High") },
    ],
    top5Negative: [
      lowConfidence,
      { description: "Felt Frustrated", ...s(11, 0, -690.54, "Medium") },
      { description: "Anxious mood", ...s(15, 13.3, -630.47, "Medium") },
      { description: "Asia session", ...s(44, 38.6, -401.67, "High") },
      { description: "Felt Rushed", ...s(12, 8.3, -533.16, "Medium") },
    ],
  },
  summary: {
    topPositivePattern: disciplined,
    topNegativePattern: lowConfidence,
    bestDay: { day: "Friday", ...s(17, 64.7, 1082.78, "Medium") },
  },
};
