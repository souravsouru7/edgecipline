// The November 2026 letter of the approved sample PDF, in the shape
// GET /reports/coach-letter returns. Test data only.

export const sampleLetter = {
  status: "ready",
  month: "2026-11",
  monthLabel: "November 2026",
  marketType: "Forex",
  greetingName: "Sourav",
  fallback: false,
  letter: {
    opening: "I wanted to take a moment to reflect on your progress during November 2026.",
    wins: "You made real strides this month, taking 23 trades across 11 trading days and bringing your net PnL to $201.47, an increase of $91.17 from last month. Your win rate rose by 12.1 percentage points to 56.5%, and your profit factor reached 1.35. With an average win of $59.92 against an average loss of $57.75, plus 100% plan adherence, your growth is very clear.",
    leaks: "We still need to address the emotional toll on your account, as your total emotion cost was -$426.85. The biggest issue came from taking 4 trades while frustrated, which cost you -$359.19. Taking 2 trades out of boredom also cost -$67.66, while 2 golden entry trades cost -$78.10.",
    focus: "Reduce frustrated trades since they cost you $359.19. Make it a simple daily rule to step away from your platform the moment you feel frustration creeping in.",
    closing: "You have proven your ability to grow and stick to your plan. Keep building on these wins, and I know you will continue to make great progress.",
  },
  stats: {
    currency: "$",
    trades: 23,
    tradingDays: 11,
    netPnL: 201.47,
    netPnLChange: 91.17,
    winRatePct: 56.5,
    winRateChange: 12.1,
    profitFactor: 1.35,
    avgWin: 59.92,
    avgLoss: 57.75,
    planAdherencePct: 100,
    emotionCost: -426.85,
    leaks: [
      { name: "Frustrated", type: "emotion", cost: -359.19, trades: 4 },
      { name: "Boredom", type: "emotion", cost: -67.66, trades: 2 },
      { name: "Golden entry", type: "ruleViolation", cost: -78.1, trades: 2 },
    ],
  },
};
