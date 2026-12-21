# Elite plan check, 21 Dec 2026

**Question:** does an Elite user get exactly what the pricing table promises?

**Short answer:** yes. Every row in the Elite column matches what the server gave a real Elite user. I found no Elite bugs. One table cell has changed since your copy: AI Loss Debrief now reads "25/day (350/month)" (fix `96b00ff`, from the Pro check).

## How it was tested

1. **Automated tests:** 20 plan-related test files, run one at a time with `--runInBand`. All 20 pass: 354 tests.
2. **Live check:**
   - I started a second copy of the backend on port 5001 with a throwaway database, which I deleted afterwards.
   - I made a fresh Elite user that isn't an admin (Razorpay, `elite_monthly`). Admins always count as Elite, so testing with an admin would prove nothing.
   - I logged 30 trades through the real API over about 50 days, covering November and December.
   - I called every feature, including real AI calls.
   - Your dev server and data were not touched.

## Feature by feature

### Journal & import
| Feature | Table says | What the app did | Result |
|---|---|---|---|
| Trades you can log | Unlimited | Trade quota shows `limit: null` (no limit); 30 of 30 saves went through | Pass |
| Screenshot auto-fill | 75/day (700/month) | `/upload/quota` shows a daily limit of 75 and a monthly limit of 700, both enforced | Pass |
| CSV export | ✓ | `/trades?export=1` returned all 30 trades | Pass |

### Analytics
| Feature | Table says | What the app did | Result |
|---|---|---|---|
| P&L calendar, equity curve, drawdown, win rate, R:R | ✓ | Snapshot and drawdown both returned 200 | Pass |
| Mind Score, streaks, pre-trade checklist | ✓ | Same for every plan | Pass |
| P&L without mistakes | ✓ | Included in psychology cost | Pass |
| Rule-by-rule results | ✓ | Unlocked (`status: ready`). Discipline shows 38 rules checked, 84% followed | Pass |
| Execution report | Trade-by-trade | Level is `detailed` and nothing is hidden. The trade table has 17 rows (entry, exit, stop, setup, quality) | Pass |

### Psychology
| Feature | Table says | What the app did | Result |
|---|---|---|---|
| Psychology cost | + trade drill-down | `drilldown` is present: each emotion lists the exact trades. Example: FOMO, −5,000 | Pass |
| Pattern detection | All modules | All modules returned | Pass |
| Trading DNA | + 30/90/365 compare | Built the 30-day and 90-day reports (level `multi_period`). `/compare` returns all three periods: 30d and 90d have reports, 365d had none yet | Pass |
| AI Leak Scan | Full breakdown | Unlocked, 1 scan per 30 days | Pass |
| Tilt Guard | ✓ | Switched on; tests pass | Pass |

### AI coaching
| Feature | Table says | What the app did | Result |
|---|---|---|---|
| AI Coach | 80/day (300/month) | Quota shows 80 a day and 300 a month. After one real message, 79 were left | Pass |
| AI Loss Debrief | 25/day | A real debrief came back. The server caps it at 25 a day **and** 350 a month, and the table now shows both | Pass |
| AI Pre-market Plan | ✓ | A real plan with a headline and bullets | Pass |
| Morning Mentor | + daily priorities | Sent by a scheduled job, so I couldn't call it live. Elite's `advanced` level adds streak, top-leak and mission priorities (`services/morningMentorService.js:315-444`). Test `morningMentorTiers` passes | Pass (tests and code) |
| AI Monthly Coach Letter | ✓ | `status: ready`, a real letter for November 2026 (19 trades), not fallback text | Pass |

### Growth
| Feature | Table says | What the app did | Result |
|---|---|---|---|
| Missions | All 21 + your own | 21 templates, 0 locked. Creating a custom mission ("Stop loss on every trade", 10 trades) returned 201 | Pass |
| Weekly AI report | + week-over-week | Level `deep`, and `deepInsights.weekOverWeek` compares with the prior week (trades, P&L, win rate, psychology score). A second build within 24 hours was refused, as designed | Pass |
| Reflections | + pattern insights | `tierLevel: advanced`, and a `behaviour` block is present: plan trend, mood on/off plan, top theme. It was empty because the test user had no reflections | Pass |
| 30-Day Discipline Programme | ✓ | `start` returned 201 and status became `active`; `leave` set it back to `none` | Pass |

### Reports & sharing
| Feature | Table says | What the app did | Result |
|---|---|---|---|
| Monthly Report Card | ✓ | November: 19 trades, 68% win rate, 84% discipline, top emotion cost FOMO | Pass |
| Monthly review | ✓ | `eligible: true`. A build returned 201 with a summary for 2026-11 | Pass |
| Download reports as PDF | ✓ | `pdfExport: true` in the Elite plan settings. The button checks it in the app | Pass (app check only) |
| Mentor Share link | ✓ | The full flow worked: create (201) → the public link shows the mentor summary, emotion leaks and trades → revoke → the link stops working ("This link is not available") | Pass |
| Priority support | ✓ | `prioritySupport: true`. Elite tickets are raised to at least "high" priority (test `supportTierPriority` passes, 22 tests). I didn't open a live ticket, because that sends real emails | Pass (tests) |

**Table check:** the Elite column the server sends to the pricing page matches the plan settings on every row.

## Issues

**No Elite bugs found.**

Small notes, no change needed:
- **Weekly report wording:** the AI wrote "dropped by -3", a double negative. If you want, add one prompt line: "say 'down 3', not 'dropped by -3'".
- **30-Day Programme:** the server says `daysLeft: 45` on day 1, because it includes the 15-day grace period. The app doesn't show this number today, but if it ever does, it should show the 30-day count.

## Not tested live (covered by tests instead)
- **Screenshot auto-fill:** no real image was uploaded; the quota was checked.
- **Morning Mentor:** sent by a scheduled job.
- **Filling the AI Coach daily limit:** I didn't send 80 messages.
- **Building six Trading DNA reports in one day:** I built two.
- **Priority support:** I didn't open a live ticket.
- **PDF:** made in the browser.

## Commands used
```
cd backend
npx jest __tests__/<unit|integration>/<name>.test.js --runInBand    # 20 files
PORT=5001 MONGO_URI_LOCAL=mongodb://127.0.0.1:27017/edgecipline_pro_check node server.js
node <scratchpad>/elitecheck.js                                     # live HTTP checks
```
