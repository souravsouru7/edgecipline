# Pro plan check, 21 Dec 2026

**Question:** does a Pro user get exactly what the pricing table promises?

**Short answer:** yes. Every row in the Pro column matches what the server gives a real Pro user. I found one real bug (Trading DNA rebuild), one gap in the table text (Loss Debrief monthly cap), and a few smaller notes.

## How it was tested

1. **Existing automated tests:** 35 plan-related test files, run one at a time with `--runInBand`.
   - Unit: 19 files, 255 tests. 252 pass, 3 fail (see issue 3; it doesn't affect Pro).
   - Integration (real MongoDB): 16 files, 225 tests. All pass.
2. **Live check:** I started a second copy of the backend on port 5001 with a throwaway database (`edgecipline_pro_check`, deleted afterwards).
   - I made a fresh, non-admin Pro user (Razorpay, `pro_monthly`).
   - I logged 16 trades through the real API, then called every feature's route. The AI features made real AI calls.
   - Your normal dev server and database were not touched.

## Feature by feature

**Key**
- ✓ = included in Pro
- — = not in Pro, by design (Elite only)
- **Pass** = what the app does matches the table

### Journal & import
| Feature | Table says | What the app did | Result |
|---|---|---|---|
| Trades you can log | Unlimited | Trade quota shows `limit: null` (no limit) and every save went through | Pass |
| Screenshot auto-fill | 50/day (500/month) | `/upload/quota` shows a daily limit of 50 and a monthly limit of 500, both enforced. Integration test `uploadTierQuota` passes | Pass |
| CSV export | ✓ | `/trades?export=1` returned all 28 trade fields. This is open to every plan | Pass |

### Analytics
| Feature | Table says | What the app did | Result |
|---|---|---|---|
| P&L calendar, equity curve, drawdown, win rate, R:R | ✓ | Snapshot and drawdown both returned 200 | Pass |
| Mind Score, streaks, pre-trade checklist | ✓ | Same for every plan | Pass |
| P&L without mistakes | ✓ | Actual P&L 6,500.5; without mistakes 8,002; split by FOMO, Revenge and Moved stop loss | Pass |
| Rule-by-rule results | ✓ | The route is unlocked for Pro (`status: ready`). Discipline showed 70% of rules followed (14 of 20) | Pass |
| Execution report | By setup & session | Level is `advanced`, with by-setup and by-session sections. The trade-by-trade table is hidden; that part is Elite | Pass |

### Psychology
| Feature | Table says | What the app did | Result |
|---|---|---|---|
| Psychology cost | Every emotion & mistake | Level is `full`, showing every emotion and mistake. Only the drill-down is hidden (Elite) | Pass |
| Pattern detection | All modules | All modules returned: streaks, confidence, mood, sessions, day of week, combinations | Pass |
| Trading DNA | Complete | Built with level `full`. A forced rebuild after new trades also worked. Compare across periods returns 403 (Elite) | Pass (but see issue 1) |
| AI Leak Scan | Full breakdown | Unlocked, 1 scan per 30 days. Unit and integration tests pass | Pass |
| Tilt Guard | ✓ | Comes back in the trade-save response and is switched on for Pro. It didn't trigger live because my trades were backdated; tests `tiltGuard` pass | Pass |

### AI coaching
| Feature | Table says | What the app did | Result |
|---|---|---|---|
| AI Coach | 40/day (200/month) | Quota shows 40 a day and 200 a month. After 2 real messages: 38 and 198 left | Pass |
| AI Loss Debrief | 15/day | A real debrief came back with a "why" and a "next" (no fallback text). The server also caps it at **200 a month** | Pass (see issue 2) |
| AI Pre-market Plan | ✓ | Real plan with a headline and 3 bullets. It needs at least 9 trades; with 6 it correctly said "not enough" | Pass |
| Morning Mentor | Personalised | No route: it's sent by a scheduled job. Level is `personalised`; tests `morningMentorTiers` pass | Pass (tests only) |
| AI Monthly Coach Letter | — | Returns `status: locked`, `upgradeTier: elite` | Pass |

### Growth
| Feature | Table says | What the app did | Result |
|---|---|---|---|
| Missions | All 21 | 21 templates, all unlocked (8 Free + 13 Pro). Custom missions return 403 (Elite) | Pass |
| Weekly AI report | Full, every 24h | First build worked. A second build straight after was refused with "wait 24 hours" (`cooldownHours: 24`, `tierLevel: full`) | Pass |
| Reflections | + score breakdown | `tierLevel: full`, and the breakdown covers plan, repeat, mood and completion | Pass |
| 30-Day Discipline Programme | — | Shows `locked`; trying to start it returns 403 (Elite) | Pass |

### Reports & sharing
| Feature | Table says | What the app did | Result |
|---|---|---|---|
| Monthly Report Card | ✓ | Returned 200 for November (no trades that month, so it said so honestly) | Pass |
| Monthly review | — | Returns `eligible: false` | Pass |
| Download reports as PDF | — | Off for Pro. The only check is in the app; see issue 4 | Pass |
| Mentor Share link | — | List shows `allowed: false`; creating a link returns 403 (Elite) | Pass |
| Priority support | — | Off for Pro. Test `supportTierPriority` passes | Pass |

**Table check:** the Pro column the server sends to the pricing page (`/trial/paywall-context`) matches the config in `backend/config/entitlements.js` on every row.

## Issues found

### 1. Trading DNA "Rebuild" sends raw database data to the app (real bug, all plans)
- **What happens:** `POST /api/trading-dna/generate` replies with `{ $__, $isNew, _doc, meta }` instead of the report. The report sits under `_doc`, so `bundle`, `ai` and `tierLevel` are missing at the top level.
- **Why:**
  - `repositories/tradingDnaReport.repository.js:24` returns a full database object (no `.lean()`).
  - `services/tradingDnaService.js:366` (`attachStaleness`) then copies it with `...report`.
- **Effect:** `frontend/features/trading-dna/hooks/useTradingDna.js:71` puts this reply straight into the page cache. After a Rebuild the DNA screen can show an empty or broken report until the page reloads.
- **Fix:** add `.lean()` to the `findOneAndUpdate` in `upsertReport`. Then add a test that the generate reply has `bundle` at the top level.
- **Fixed** in `11f536f`. New test `__tests__/integration/tradingDnaUpsert.test.js` (fails without the fix). Live: the generate reply now has `bundle`, `ai` and `tierLevel` at the top level.

### 2. Loss Debrief monthly cap isn't shown in the table
- **What happens:** the server limits Pro to 15 a day **and** 200 a month (Elite: 25 a day and 350 a month), but the table only says "15/day". AI Coach and Screenshot rows show both numbers.
- **Fix:** in `backend/utils/tierCatalog.js:270`, show "15/day (200/month)", the same way as the coach row.
- **Fixed** in `96b00ff`. Live table: Pro "15/day (200/month)", Elite "25/day (350/month)".

### 3. One old unit test fails (Free plan only, not a product bug)
- **What happens:** 3 tests in `__tests__/unit/uploadQuotaGate.test.js` fail. Free uploads now also read a database usage counter, the test doesn't stub it, and the call times out.
- **Fix:** mock `models/UsageCounter` in that test.
- **Fixed** in `3aefaab`. All 4 tests pass.

### 4. PDF download is only locked in the app
- **What happens:** there's no server route for PDFs, and `pdfExport` is only checked in `frontend/features/export/DownloadPdfButton.jsx:33`.
- **Risk:** low, because the PDF is built from data the user can already see.
- **Fix:** nothing needed now. If PDFs ever move to the server, check `pdfExport` there.
- **No change**, as planned.

### 5. Pro daily limits can be changed by environment variables
- **What happens:** `COACH_PREMIUM_DAILY_LIMIT` and `UPLOAD_PREMIUM_DAILY_LIMIT` (`backend/config/index.js:335`, `:343`) override 40 and 50. Neither is set today, so the numbers are right.
- **Risk:** if someone sets one in production, the table would change with it, but the price promise wouldn't.
- **Fix:** keep these out of the production env, or remove the override.
- **No change**: neither variable is set.

## Small things noticed (not plan problems)
- **Weekly AI report text** contained `->` and an ALL-CAPS line ("LOW SAMPLE SIZE WARNING"). Both are against the copy rules. It comes from the AI prompt or output.
- **AI Coach** answered from slightly old data: it said "no losing trades" when 6 had just been saved. Its trade context is cached for 5 minutes (`services/coachContextService.js:14`). Worth a fresh fetch after a new trade.
- **Pre-market Plan** produced one awkward line: "Keep your overall daily trade count well below 31% of your usual volume".

### Fixed from the small things
- **Weekly report copy:** fixed in `c2d7353`. The prompt now asks for one plain mention of a small sample, sentence case and `→`, and the week label uses `→`. Live: "This analysis is based on a small sample of 5 trades, so treat it as an early read." No ALL-CAPS words and no `->`.
- **AI Coach old data:** fixed in `9633720`. The cache key now includes the trade-data version, so a saved trade means a fresh context on the next message. Covered by a new test in `coachContext.test.js`.

## Not tested live (covered by automated tests instead)
- **Screenshot auto-fill:** I didn't upload a real image (that needs the OCR worker). I checked the quota numbers.
- **Morning Mentor:** sent by a scheduled job.
- **Filling the AI Coach daily limit:** I didn't send 40 real messages; the quota tests cover it.

## Commands used
```
cd backend
npx jest __tests__/unit/<name>.test.js --runInBand          # 19 files
npx jest __tests__/integration/<name>.test.js --runInBand   # 16 files
PORT=5001 MONGO_URI_LOCAL=mongodb://127.0.0.1:27017/edgecipline_pro_check node server.js
node <scratchpad>/procheck.js and procheck2.js              # live HTTP checks
```
