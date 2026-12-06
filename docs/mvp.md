# Edgecipline MVP

Version: 1.0
Date: 2026-12-06
Owner: Edgecipline Private Limited

## 1. What the MVP is

Edgecipline is a trading journal that shows traders what their emotions and broken rules cost them, in money, and gives them one thing to fix next.

Who it is for:
- Retail Forex traders.
- Indian stock and options traders (NSE / BSE).
- Mostly on phones (Android and iPhone), also on the web.

What it is not: no signals, no predictions, no broker linking, no trading from the app.

## 2. The core loop

1. **Log a trade.** Snap the broker screenshot, Quick log it in five taps, or type it in. Logging is never paywalled.
2. **See the leak.** Analytics, the Leak Scan and the Insights hub turn trades into money lost to revenge, fear, FOMO and broken rules.
3. **Get one focus.** Home shows one next step; the AI Coach answers from the trader's own data.
4. **Keep the habit.** Checklist before trading, reflection after, streaks, missions and the Mind Score reward discipline, never trade count or winning.

If a trader does this loop for a week, the MVP has done its job.

## 3. What is in the MVP

Everything below is built and works on Web, Android and iPhone (Forex and Indian market), unless marked.

### 3.1 Every plan (Free and up)

| Feature | What it does |
|---|---|
| Sign up and sign in | Email, Google, Apple (iPhone). Secure sessions, account deletion |
| Onboarding | Market → about you → first trade → free Leak Scan → first leak in money |
| Log a trade | Snap a screenshot (AI fills it in), Quick log, or the full form. One form for both markets |
| Journal | Every trade, search, filters, edit, delete and restore |
| Setups and checklist | Strategies written as rules; tick them before a trade |
| Analytics | Win rate, P&L, sessions, setups, psychology, mistakes, discipline |
| Leak Scan | Upload last month's P&L screenshots; see what emotions cost (total) |
| Mind Score | A 0-100 psychology score (never P&L), levels and calm wins |
| Streaks | Journal, checklist and rule streaks |
| Reflection | 30-second evening check-in |
| Missions | Basic habit missions |
| AI Coach | Ask questions about your own trading |
| Trading DNA, weekly report | Basic versions |
| CSV export | All trades, per market |
| Help | "How it works" on 19 features, Help articles, support tickets |

### 3.2 Paid plans

| Plan | Price | Adds |
|---|---|---|
| Starter | INR 349 a month | Report Card (shareable month image), more AI reads (20 a day) and coach questions (10 a day). New buyers get Pro free for 7 days, once |
| Pro | INR 699 a month | P&L without mistakes, Tilt Guard, AI Loss Debrief, AI Pre-market Plan, what each setup rule earns, full psychology cost and Trading DNA, full weekly report, all 21 missions. 50 AI reads and 40 coach questions a day |
| Elite | INR 999 a month | Monthly review, Coach Letter, PDF export, 30-Day Discipline Programme, Mentor Share, own missions, Trading DNA 30/90/365 compare, trade-by-trade drill-downs, priority support. 75 AI reads and 80 coach questions a day |

Free gets 10 AI screenshot reads a month and 5 coach questions a week.

Payments: Razorpay on the web, Google Play on Android, Apple In-App Purchase on iPhone. The first 200 paying buyers become Founding Members (badge, price locked 6 months).

### 3.3 Rules the MVP keeps

- Logging a trade is never blocked by a paywall.
- Every upgrade goes to the Plans page with the plan picked. At most one banner and one upgrade prompt per session.
- If the AI returns nothing, the field is hidden: never placeholder text. Wait times shown are the real ones.
- Celebrations are calm: a check, a haptic, one line.
- Works in dark mode (default) and light mode.

## 4. Not in the MVP (on purpose)

- Live trading, order execution, broker account linking or auto-sync.
- Buy/sell signals, predictions, copy trading.
- Social feed, public profiles, leaderboards, discipline ranking.
- Backtesting, real-time market data, options payoff charts.
- Tax filing, portfolio management.
- Coach or institution dashboards, team accounts, white label.
- Batch screenshot upload, timezone picker, voice input for the coach.
- Any promise of profit or financial advice.

## 5. Launch checklist

| Item | Status |
|---|---|
| Code for the four plans and all features above | Done, on branch feat/three-tier-subscriptions |
| Merge into staging and deploy the backend to EC2 | To do (founder) |
| Server settings (.env on EC2) | No new required variables. Optional: FREE_UPLOAD_CAP_MODE=enforce and the v4 timeouts (all have safe defaults) |
| Decide the free trade limit (FREE_TRADE_LIMIT_ENFORCED) | Open: free logging for everyone (code default) or 2 trades per market |
| Starter / Pro / Elite products in Play Console and App Store Connect at INR 349 / 699 / 999 | To check (founder) |
| New Android and iPhone builds | To do (founder handles the stores) |
| Production build of the web app | Passes (102 pages) |
| Payment isolation check (each build shows only its own payment system) | In CI |
| Help articles seeded (32, including 19 feature guides) | Done locally; run the seed script on the server after deploy |
| Production server memory (908 MB, no swap) | Risk: add swap or a bigger instance before launch |

## 6. How we know it works (first 90 days)

| Goal | Measure | Target |
|---|---|---|
| Activation | Sign-up → first saved trade | 60% or more |
| Activation | New users who try a screenshot | 40% or more |
| Activation | Screenshots that are read correctly | 80% or more |
| Habit | Users who log on 3+ days in their first week | Track from launch |
| Habit | Users viewing Analytics or Insights weekly | 50% or more |
| Retention | Day 7 and day 30 return | Track by cohort |
| Revenue | Free → paid conversion, by plan and platform | Track from launch |
| Revenue | Leak Scan → paid conversion | Track from launch |
| Quality | Screenshot field accuracy, top 10 brokers | 85% or more |
| Quality | Coach answers that fail | Track from launch |

## 7. Biggest risks

| Risk | What we do about it |
|---|---|
| AI cost grows faster than revenue | Per-plan daily and monthly caps, cost tracking per feature, free users capped at 10 AI reads a month |
| Screenshot reading is wrong for some brokers | Review before save, a second careful read for Indian screenshots, NSE ticker list, Quick log and typing as fallbacks |
| AI provider outage | Fallbacks for every AI feature, honest messages, questions refunded when the coach fails |
| Traders expect signals | Clear positioning; the coach is told never to give signals |
| Small production server | Add swap or a bigger instance; PM2 restarts a worker that dies |
| Three payment systems drift apart | One plan resolver, reconciliation every 15 minutes, a CI check per build |
