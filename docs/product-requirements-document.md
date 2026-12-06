# Edgecipline Product Requirements Document (v3 - App DNA)

Version: 4.0
Last updated: 2026-12-06
Owner: Edgecipline Private Limited
Status: Living document. This file is the single source of truth for what Edgecipline is, how it makes money, what every feature does, how it is built, and what is still open.

## 0. Document Info

### 0.1 How To Use This Document

- Sections 1-7 explain the product and the business: who it is for, why it exists, how it earns.
- Sections 8-11 describe every feature, screen, flow, and scoring formula.
- Sections 12-16 describe the system: architecture, API, data, security, reliability.
- Sections 17-24 cover metrics, scope limits, risks, roadmap, known gaps, open questions, and a glossary.
- Platform columns: **Web** = browser app. **Android** = Google Play app. **iOS** = App Store app (iPhone only). **Yes** = available, **No** = not available, **Native** = uses the phone's own system features.
- All money values are in Indian Rupees and written as INR.

### 0.2 What Changed In v4.0 (Since v3.1, 2026-11-28)

Plans and payments
- Four plans replace "Pro only": Free, Starter (INR 349 a month), Pro (INR 699), Elite (INR 999). One file decides every limit and feature level: backend/config/entitlements.js (section 8).
- Razorpay, Google Play and App Store each sell Starter, Pro and Elite monthly. Old Pro 3-month and 6-month buyers keep Pro until they expire.
- 7-day Pro taste for new Starter buyers (once per account). Founding Member: the first 200 paying buyers get a numbered badge and today's price locked for 6 months.
- Payment ledger: Razorpay entitlement is also worked out from a ledger (shadow mode), captured payments are reconciled every 15 minutes, and Apple notifications are de-duplicated.
- Logging a trade is never paywalled. The free trade limit is now a switch (FREE_TRADE_LIMIT_ENFORCED, off by default); what Free pays for is AI screenshot reads (10 a month).

New features by plan
- Free: AI Leak Scan (what emotions cost you, from last month's P&L screenshots).
- Starter: monthly Report Card (shareable image).
- Pro: P&L without mistakes, Tilt Guard, AI Loss Debrief (shown in the "Logged" sheet), AI Pre-market Plan, rule-by-rule setup results, all 21 missions.
- Elite: Monthly review, Coach Letter, PDF export, 30-Day Discipline Programme, Mentor Share, own missions, Trading DNA 30/90/365 compare, trade-by-trade drill-downs, priority support.

Logging
- One shared trade form for Add and Edit, Forex and Indian. Quick log (a trade in five taps), smart defaults (last instrument, size, setup), checklist ticks carried into the log, "Snap your trade" first on the + sheet, and a calm reward sheet after every save.
- Indian screenshots: tickers come from NSE's stock list (not the AI's memory), a second careful read with Gemini 3.8 Flash when the first looks wrong, and the stock name shown as printed.
- Uploads: a slow upload is retried once, failures are explained plainly, and Node's 5-second socket limit no longer cuts off slow images.

Navigation and design
- Four places: Home, Journal, Insights, You (phone tabs: Home, Journal, + Log, Insights, You).
- Insights hub: Analytics plus a Reports hub, five plain questions answered from your own trades, one focus first, then strengths, then leaks as money to keep.
- Home: one next-best-action hero, a calmer order, one coach card.
- One lock style (LockedFeature, "Unlock with {Plan}"). Locks blur the trader's own numbers, never samples. Every upgrade goes to /pricing with the plan picked. At most one banner and one upsell prompt per session.
- Design rules: only --ec-* colour tokens, one green accent, no purple, Inter only, sentence case, lucide icons (no emoji as icons), one global focus ring, dark and light both readable. Enforced by lint (frontend/eslint-rules).

Guides and Help
- "How it works" (ⓘ) on 19 features, a one-time "New here?" hint under page titles, a Help article per feature, and Help suggests the article for the page you are on.

Other
- Onboarding: market → about you → first trade → free Leak Scan → first leak.
- Streaks: a reflection or a planned day off keeps the streak.
- AI Coach: premium side panel, starter questions, one question count, a clear paid limit, rides out short connection drops.
- Mind Score: calm coach voice everywhere; clearer locked card. Missions count screenshot batches and Indian trades.
- AI cost: per-feature cost tracking with an admin dashboard; the Mind Score cron no longer calls Gemini for dormant users; Trading DNA has a thinking cap so reports aren't cut off.
- Security: users can no longer delete other users' images; the free trade limit is atomic.

### 0.3 What Changed In v3.1 (Since v3.0, 2026-11-08)

- Mind Score (/progress): a 0-100 psychology score (never P&L) with 6 levels, Mind Wins, weekly targets, an instant reward after each journal save, a Home card, and at most one positive push a day.
- App redesign: dark theme by default (Dark / Light / System), shared design system, a desktop sidebar, and a new phone bottom nav (Home, Journal, + Log, Coach, More) used by both markets.
- Home rebuilt around "Today's plan" (3 daily steps), the Mind Score card, and the AI Coach Feed (the old ai-coach analytics routes now redirect to Home). Live micro-animations are on, and off under reduced motion.
- Settings: Appearance, Notifications (3 sub-pages), Trading limits (daily loss limit and max trades per day per market), and a CSV export with every journal field.
- Gemini cost controls: per-call token metering (AiUsage), an optional daily token budget, Pro fair-use caps (coach 40 per day, uploads 50 per day), a shared circuit breaker, and hedged extraction calls (backup at 8s, give up at 25s).
- Notifications run in each user's local time (the timezone comes from the device), with fixes for weekends, DST and recipients, per-type expiry, a 6-per-day push cap, and promotions only from 09:00 to 21:00. The smart-notification worker now has its own PM2 app.
- Trade save no longer shows "Request timed out" after the trade has saved. Every trade from a multi-trade screenshot can be saved. Cancelling an upload no longer hangs.
- Auth: redesigned sign-in and sign-up screens, an Android-only animated hero, an instant branded sign-out overlay, and a welcome email sent once per account.
- iOS 1.0 approved on 2026-11-13 and live. 1.0.1 (build 13) submitted on 2026-11-22.
- Signed-in users get a larger global rate limit (600 requests per 15 minutes).

### 0.4 What Changed In v3.0 (Since v2, 2026-09-18)

- iOS app 1.0 (build 7, iPhone only) submitted to App Review on 2026-11-01, with Apple In-App Purchase, Sign in with Apple, push, and checklist reminders.
- Three billing systems now feed one Pro status: Razorpay (web), Google Play Billing (Android), Apple In-App Purchase (iOS).
- The 7-day signup trial is retired. The free tier is 2 trades per market, lifetime, shared between screenshot uploads and manual entry.
- AI coach chat launched with a weekly free quota (5 questions), streaming answers, specific error messages, automatic refund of a question when the answer fails, and in-place retry.
- Discipline streak system (journal, checklist, rule streaks) replaced the dashboard win-streak KPI.
- Trades list rebuilt: keyset paging, server-side search and filters, virtualised rows, whole-period header totals.
- Reliability: OCR stalled-job reaper, bounded client polling (10 minutes), idempotency keys on trade creation, client timeout above server deadline.
- Settings page redesigned; setups pages share one SetupBuilder; app tutorial can be replayed.
- RescueBanner close button now dismisses per touchpoint and stacks on small phones.
- Default AI model is now gemini-3.5-flash (gemini-2.5-flash is closed to new API projects).

### 0.5 Documents This Replaces Or Supplements

- Replaces: the previous version of this file, docs/edgecipline-prd-v2.html (kept as a historical snapshot, dated 2026-07-11), and the product parts of AI_CONTEXT.md (dated 2026-04-25, out of date on plans and payments).
- Deep-dive companions (still valid, this PRD summarises them): docs/coach-chat.md, docs/notifications-workflow.md, docs/discipline-streak-system.md, docs/reflections.md, docs/onboarding.md, docs/google-play-billing.md, docs/ios-app-store-handoff.md, docs/security-and-access-document.md, docs/failure-mode-audit.md, docs/discipline-ranking-spec.md (proposal), tests/performance/CAPACITY-REPORT.md.

## 1. Identity

### 1.1 One-Line Definition

Edgecipline is an AI discipline coach for retail traders. It builds your trading journal from broker screenshots, then shows you - with your own data - what makes you money, what costs you money, and what to do next.

### 1.2 Mission

Help retail traders become consistent by making journaling effortless and turning the journal into honest, specific coaching about behaviour, not predictions about the market.

### 1.3 Positioning

| Element | Wording |
|---|---|
| Category | AI Discipline Coach for retail traders |
| Wedge (acquisition hook) | The trading journal that fills itself from your broker screenshots. |
| Vision | A discipline operating system for retail traders. |
| Sign-off | Edgecipline. Trade with discipline. |
| App store name | Edgecipline - AI Discipline Coach |
| SEO description | The AI Discipline Coach for retail traders - auto-logs your trades via screenshot OCR, then coaches you toward consistency with psychology analytics, missions, and streaks. |
| Promo lines | Every trade tells a story - most traders never read it. / Just screenshot your broker. Our AI reads it and logs the whole trade. Instantly. / Zero typing. / Forex. Indian F and O. One disciplined journal. |

Messaging order (from strongest to supporting): screenshot-to-journal hook → Indian broker support → psychology cost ("what your emotions cost you") → coaching layer (coach chat, missions, streaks, morning mentor) → Trading DNA.

### 1.4 Voice Rules

- Never give signals, predictions, price targets, or financial advice.
- Speak from the user's data: "this is what your data shows", never "the market will".
- Never invent numbers. If there is not enough data, say so (locked states).
- End coaching with one concrete action.
- No shaming. Broken streaks and losses are framed as information, not failure.
- Plain, short English. Indian traders are a primary audience; use their terms (F&O, CE/PE, lot, expiry, NIFTY, BANKNIFTY).

### 1.5 Brand

| Element | Value |
|---|---|
| Brand green (marketing) | #16C784 on #070B0F |
| App primary green | #0D9E6E |
| Error red | #D63B3B |
| Gold accent | #B8860B |
| Navy text | #0F1923 |
| App background | Dark #0A0D12 (app accent #22C78E); light theme #F0EEE9 (theme colour #F4F2EE) |
| Theme | Dark (default), Light, or System. Stored in localStorage `ec-theme` and applied before first paint (frontend/utils/themeBoot.js); also sets the browser theme colour and the native status and navigation bars. Tokens are `--ec-*` in frontend/app/design-system.css |
| Fonts | Plus Jakarta Sans (UI), JetBrains Mono (numbers, data), self-hosted |
| Icons | lucide-react |
| Market palettes | Separate accent palettes for Forex and Indian mode (frontend/config/marketThemes.js) |

## 2. Problem Statement

Retail traders know they should journal, but most do not do it consistently. Manual journaling is slow, repetitive, and emotionally uncomfortable after losses. When traders do journal, the records are incomplete and do not connect execution, psychology, setup rules, and P&L.

So traders cannot answer the questions that matter:

- Which market, session, setup, or instrument actually makes me money?
- Am I following my plan or trading emotionally?
- How much do FOMO, revenge trading, overconfidence, and broken rules cost me?
- Which mistakes repeat most often?
- What should I change next week?

Edgecipline removes the journaling friction (screenshot → structured trade) and turns the journal into coaching.

## 3. Target Users

### 3.1 Primary

- Retail Forex traders on MT4, MT5, cTrader, or any broker that shows trade history screenshots.
- Indian retail traders, especially NSE/BSE options and F&O traders using Zerodha, Upstox, Angel One, Dhan, Groww, Fyers, 5paisa, ICICI Direct, Kotak Securities, or Paytm Money.

### 3.2 Secondary

- Serious early-stage traders who are not yet profitable but will review their behaviour.
- Small trading communities, mentors, and educators who want students to journal.
- Trading coaches (future: mentor dashboards).

### 3.3 Not For (v1)

- Institutional desks.
- High-frequency or fully automated traders.
- Users who will only accept direct broker sync.
- Users looking for signals, copy trading, or financial advice.

## 4. Personas

### Persona 1: The Inconsistent Retail Trader

Trades often, no reliable journal, remembers big wins and losses emotionally. Needs fast logging, clear P&L and win rate, simple feedback on repeated mistakes, and a low-friction mobile experience.

### Persona 2: The Discipline-Focused Trader

Has a strategy and rules but breaks them. Cares about process over outcome. Needs setup checklists, plan-adherence analytics, psychology tags, streaks, and a weekly review.

### Persona 3: The Indian Options Trader

Trades NIFTY, BANKNIFTY, CE/PE options, or intraday stocks. Needs Indian market mode, broker-aware extraction, option fields (strike, expiry, option type, lot size), rupee P&L with brokerage and taxes, and analytics kept separate from Forex.

### Persona 4: The Mobile-First Trader

Trades and reviews from a phone. Needs gallery upload, fast navigation, push reminders, and a checklist that lives in the notification shade.

### Persona 5: The iPhone Trader (new in v3)

Same needs as Persona 4 on iOS. Expects Sign in with Apple, App Store subscriptions managed from iOS settings, and native-quality reminders.

## 5. Value Proposition

Edgecipline saves time by turning screenshots into structured trades, then uses the journal to reveal behavioural and strategic patterns.

- Less manual journaling (screenshot in, journal out, zero typing).
- Better self-awareness (psychology cost, self-awareness score, Trading DNA).
- Clear discipline feedback (setup score, streaks, missions, discipline score).
- Market-specific support for Forex and Indian traders.
- An AI coach that answers questions using the user's own trades.
- A daily and weekly review loop (morning mentor, evening reflection, weekly report).

## 6. Goals And Principles

### 6.1 Business Goals

- Acquire early retail traders in India and in Forex communities.
- Convert free users to a paid plan (Starter, Pro or Elite) after they see their own leaks in money (Leak Scan, first insights).
- Build a defensible data layer on trade behaviour, psychology, setups, and outcomes.
- Own the "discipline-first journal" position, clearly distinct from signal apps.

### 6.2 User Goals

- Log trades quickly.
- Understand what works and what does not.
- Follow rules more consistently and reduce impulsive trades.
- Review each week with specific actions.

### 6.3 Product Principles

- Reduce journaling friction first.
- Show insights only when enough data exists; otherwise show a locked state that says what is needed.
- Keep Forex and Indian data fully separate.
- Coach discipline; never predict the market.
- Every insight ends in an action.
- Failures must be honest and recoverable: say what failed, never charge the user for our failure, always offer a retry.

## 7. Platforms And Release Status

| Platform | Status (2026-12-06) | Details |
|---|---|---|
| Web | Live. The four-plan release is on branch feat/three-tier-subscriptions, to be merged into staging and deployed | Next.js static export. Payments via Razorpay. Admin console lives here only. |
| Android | Live on Google Play (1.1.2) | Capacitor 6, appId com.edgecipline, minSdk 24, targetSdk 36. Version set by EDGE_VERSION_CODE / EDGE_VERSION_NAME at build time. Latest AAB built is versionCode 24; check Play Console for the next free code before building. Google Play Billing. |
| iOS | 1.0 approved 2026-11-13 and live. 1.0.1 (build 13) submitted 2026-11-22 with auto-release | iPhone only, rated 18+, free download, 175 countries, category Finance / Productivity. Apple In-App Purchase, Sign in with Apple, push via APNs → FCM, checklist reminders. 1.0.1 adds the privacy manifest reason-code fix (ITMS-91055) and the Google sign-in fix. |

Company: Edgecipline Private Limited. Production API: api.edgecipline.com. Website: edgecipline.com. App Review demo account is on the Free plan. Store builds with the four plans (Starter / Pro / Elite products) still need to be built and submitted; the founder handles the stores.

## 8. Business Model And Entitlement

### 8.1 Plans

| Plan | Price (web) | Who it is for | Sold on |
|---|---|---|---|
| Free | INR 0 | Trying the journal | Logging with no cap (see 8.5), 10 AI screenshot reads a month, 5 coach questions a week, free Leak Scan |
| Starter | INR 349 / 30 days | Building the habit | Monthly Report Card, more AI reads and coach questions |
| Pro | INR 699 / 30 days | Finding and fixing leaks | P&L without mistakes, Tilt Guard, Loss Debrief, Pre-market Plan, full psychology cost and Trading DNA, all missions |
| Elite | INR 999 / 30 days | Serious, coached traders | Monthly review, Coach Letter, PDF export, 30-Day Discipline Programme, Mentor Share, own missions, 30/90/365 compare, priority support |

- Prices: TIER_PRICES_INR in backend/constants/plans.js; web plans in backend/services/paymentService.js (PLAN_CONFIG). Old Pro plans (INR 349 / 899 / 1499 for 30 / 90 / 180 days) are kept as recognised, not orderable, so old payments and webhook retries still validate. Never remove entries.
- Every pre-tier paid record maps to Pro (its limits were exactly today's Pro limits), so nobody lost anything.
- Store prices are set in Play Console and App Store Connect, not in code. Store fees (15-30%) are absorbed.
- Struck-through prices must be a real purchasable price; invented "was" prices are rejected by a sanity check.

### 8.2 Store Products

| Store | Sellable today | Kept for existing buyers |
|---|---|---|
| Google Play (product edgecipline_pro) | edgecipline-starter-monthly, edgecipline-pro-monthly, edgecipline-elite-monthly | edgecipline-pro-3month, edgecipline-pro-6month |
| Apple App Store | com.edgecipline.starter.monthly, com.edgecipline.pro.monthly, com.edgecipline.elite.monthly | com.edgecipline.pro.3month, com.edgecipline.pro.6month |

Google Play: 7-day grace period, 30-day account hold, Billing Library 8.0.0. Each store purchase opens a tier window; the user gets the highest tier among their live windows.

### 8.3 Which Payment System Each Build Shows

| Build | Razorpay | Google Play Billing | Apple IAP |
|---|---|---|---|
| Web | On | Off | Off |
| Android | Off | On | Off |
| iOS | Off | Off | On |

- Controlled by NEXT_PUBLIC_PAYMENTS_ENABLED, NEXT_PUBLIC_PLAY_BILLING_ENABLED, and NEXT_PUBLIC_APP_STORE_BILLING_ENABLED. scripts/build-mobile.mjs pins these per target and fails the build on a conflict; disabled paywalls are replaced with empty stubs.
- Every upgrade button checks canShowPurchaseUI(). Plans live on /pricing (web) and in the store paywalls (Android, iPhone), each showing the four tier cards.
- CI runs check-payment-isolation (now covering Apple IAP on iOS) so no build ships the wrong payment code.

### 8.4 Which Plan A User Has

- The tier is resolved from every live entitlement: Razorpay (tier-aware ledger), Google Play tier windows, App Store tier windows, admin grants. The highest live tier wins; when it ends, the user drops to the next live tier or Free.
- Admins count as Elite. The old signup trial stays retired (TRIAL_ENABLED off).
- 7-day Pro taste: a new Starter buyer gets Pro for 7 days, once per account (PRO_TASTE).
- Founding Member: the first 200 paying buyers on any store get a numbered badge and today's price locked for 6 months (FOUNDING_MEMBER). Admin grants and trials never take a seat.
- Entitlement ledger: Razorpay entitlement is also derived from a ledger of payments and adjustments (ENTITLEMENT_LEDGER_MODE=shadow: computed and compared, not yet authoritative). Captured payments are reconciled every 15 minutes (CHECKOUT_RECONCILE_CRON).
- The app reads entitlements.levels and entitlements.requiredTiers from /api/trial/status, so it keeps no copy of the matrix.

### 8.5 Limits And Feature Levels

The only source is backend/config/entitlements.js. The Plans page, the "Compare all features" table, every lock and every guide read from it. Same AI models and the same output quality on every plan: plans change scope, never quality.

| Area | Free | Starter | Pro | Elite |
|---|---|---|---|---|
| Logging trades (typed, Quick log, screenshot) | No cap* | No cap | No cap | No cap |
| AI screenshot reads | 10 a month | 20 a day (300 a month) | 50 a day (750 a month) | 75 a day (1,100 a month) |
| AI Coach questions | 5 a week | 10 a day (150 a month) | 40 a day (400 a month) | 80 a day (700 a month) |
| AI Loss Debrief | - | - | 15 a day (200 a month) | 25 a day (350 a month) |
| Analytics, Mind Score, streaks, checklist, reflections, CSV export | Yes | Yes | Yes | Yes |
| Leak Scan | Total + top leaks | Total + top leaks | + what each leak cost | + what each leak cost |
| Psychology cost | Total + top 3 leaks | Total + top 3 leaks | Every emotion, mistake and rule | + trade-by-trade drill-down |
| Trading DNA | Basic | Basic | Full | + 30 / 90 / 365-day compare |
| Weekly report | Basic | Basic | Full | Deep week-on-week review |
| Reflections, Morning Mentor | Basic | Basic | Personalised | Advanced |
| Execution report | Overview | Overview | By setup and session, stop/target adherence | + trade by trade |
| Missions | Basic set | Basic set | All 21 | All 21 + own missions |
| Report Card | - | Yes | Yes | Yes |
| P&L without mistakes, Tilt Guard, Pre-market Plan, rule-by-rule setup results | - | - | Yes | Yes |
| Monthly review, Coach Letter, PDF export, Discipline Programme, Mentor Share, priority support | - | - | - | Yes |

*The old Free limit (2 trades per market, lifetime, shared between uploads and typing) still exists behind FREE_TRADE_LIMIT_ENFORCED. The code default is off; turn it on only on purpose (see section 24). When on, over-limit saves get HTTP 402 TRADE_LIMIT_REACHED.

How limits answer:

| Limit hit | Response |
|---|---|
| Coach (Free weekly / paid daily or monthly) | HTTP 402 COACH_QUOTA_EXHAUSTED / COACH_DAILY_LIMIT, with the plan that lifts it |
| AI screenshot reads | HTTP 429 UPLOAD_DAILY_LIMIT (same shape shipped apps already handle). Free sees a calm "free screenshot reads used" card: "Type it in instead" first, "See plans" second |
| Loss Debrief | Falls back to a simpler debrief built from the user's own numbers |
| Feature below the user's plan | The server shapes the response (empty fields plus a tierLimits block naming the plan); the app shows LockedFeature with "Unlock with {Plan}" |

Upsell rules:
- Every upgrade goes to /pricing with the plan preselected; the pay modal only confirms and pays.
- At most one banner and one upsell prompt per session. Upgrade prompts at the pain moment (a loss at least 2x the usual, after 5+ losses of history) at most once a day per kind.
- Logging a trade is never blocked by a paywall. Free is shown as a card on the Plans page but never sold.
- Button text: "Unlock with {Plan}" in context, "See plans" otherwise. Never "Premium".

### 8.6 Promotions And Referrals

- Coupons: percent or flat discount, total caps, per-user caps, first-time-payer rules, atomic capacity reservation at checkout (web only).
- Campaigns and influencers with attribution tracking (AttributionTouch).
- Referral short links: edgecipline.com/r/<slug> → /register?ref=<slug>. No user-to-user referral reward exists yet.
- Admin can activate or extend a plan manually.

### 8.7 Lifecycle Funnels

| Funnel | Touchpoints | Channels |
|---|---|---|
| Subscription rescue | 7, 3, 1 days before expiry; expiry day; 3, 7, 14 days after | In-app RescueBanner, push, email |
| Free-tier nudge | 1, 3, 7, 14 days after the last free trade; ends at day 21; max 3 pushes per day | In-app banner, push |

The RescueBanner (frontend/components/RescueBanner.js) polls GET /rescue/banner every 5 minutes and on focus, has 7 tones, remembers dismissal per touchpoint, and only shows a buy button where purchase UI is allowed.

## 9. Feature Catalog

### 9.1 Account And Authentication

| Feature | What it does | Web | Android | iOS |
|---|---|---|---|---|
| Sign-in and sign-up screens | Centred app-icon brand with a glow and a large headline. Apple, Google, and "Continue with email" are matching buttons; the email form opens on tap (starts open if it has content or is the only option). | Yes | Yes | Yes |
| Animated sign-in hero | Breathing glow, floating logo tile with a pulse ring, a self-drawing equity curve with a live-price dot, a slow shine on the main button. Transform and opacity only; off under reduced motion. | No | Yes | No |
| Welcome email | Branded HTML email via Resend, sent once per account (atomic welcomeEmailSentAt claim, accounts under 7 days old, never retried). Email signups get it at signup; Google and Apple users get it on terms acceptance. Never blocks signup. | Yes | Yes | Yes |
| Email registration | Sign up with email and password (8+ chars, upper, lower, number, symbol). Picks up ?ref= referral. | Yes | Yes | Yes |
| Email login | 5 failed attempts lock the account for 15 minutes. | Yes | Yes | Yes |
| Google sign-in | One tap. Native plugin on mobile, popup then redirect on web. Cannot take over an existing password account. Native Google and Apple sign-in time out after 2 minutes, so a silent native call ends in an error instead of spinning (iOS 1.0.1 fixed a Podfile issue that made Google sign-in hang). | Yes | Yes | Yes |
| Sign in with Apple | Supports Apple private relay emails. | No | No | Yes |
| Forgot / reset password | Emailed one-time code (hashed, 10-minute expiry, attempt lockout). Reset revokes all sessions. | Yes | Yes | Yes |
| Terms gate | Must accept the current Terms and Privacy version before using the app. | Yes | Yes | Yes |
| Secure session | 15-minute access token plus rotating refresh token. Web: memory + httpOnly cookie. Mobile: Android Keystore / iOS Keychain (this device only). | Yes | Native | Native |
| Log out / log out everywhere | Revokes the current or all sessions. A branded overlay appears on tap; remote steps run in parallel, capped at 2.5 seconds; double taps are ignored; the overlay crossfades into the login form. | Yes | Yes | Yes |
| Delete account | In-app permanent deletion of all user data. On iOS, Apple-linked accounts re-confirm with Apple so the Apple authorisation is revoked first (best effort, never blocks deletion). | Yes | Yes | Yes |
| Public deletion page | /delete-account explains deletion (Play requirement). | Yes | Yes | Yes |
| In-app browser warning | Warns when Google sign-in is blocked inside another app's browser. | Yes | - | - |

### 9.2 Onboarding

| Feature | What it does | Web | Android | iOS |
|---|---|---|---|---|
| First-login welcome | Full-screen 3-slide intro: what Edgecipline is, market picker, what a setup is. | Yes | Yes | Yes |
| Guided onboarding | Resumable, skippable steps: market → about you (trading style: Scalper, Intraday, Swing, Position, Investor) → first trade (snap, type, or "I haven't traded yet") → free Leak Scan → first leak shown in money. Ends on Home of the chosen market. | Yes | Yes | Yes |
| Feature guides | An ⓘ next to 19 feature titles opens "How it works": what it is, what you do, when it updates, which plan. A one-time "New here? See how X works" hint shows under the title for the first 2 visits. Text lives in frontend/features/shared/guides/featureGuides.mjs. | Yes | Yes | Yes |
| Getting started card | Dashboard checklist: start onboarding, create first setup, import first trade. | Yes | Yes | Yes |
| Replay tutorial | Settings → "Replay app tutorial" opens the dashboard with ?tour=1 and replays the welcome. | Yes | Yes | Yes |
| Existing users | Older accounts are migrated quietly and skip straight to the dashboard. | Yes | Yes | Yes |

### 9.3 Market Modes

| Feature | What it does | Web | Android | iOS |
|---|---|---|---|---|
| Forex mode | Journal, analytics, setups, dashboard for Forex. | Yes | Yes | Yes |
| Indian Market mode | Same, for Indian stocks and options, under /indian-market/*. | Yes | Yes | Yes |
| Market switcher | One switch in the header or drawer. Each market keeps its own data and quota. | Yes | Yes | Yes |
| Indian fields | Segment, instrument type, underlying, option type (CE/PE), strike, expiry, lot size, quantity, exchange, sector, brokerage, STT and taxes. | Yes | Yes | Yes |
| Currency and labels | Money, symbols, and field names follow the active market. | Yes | Yes | Yes |

### 9.4 Logging A Trade

| Feature | What it does | Web | Android | iOS |
|---|---|---|---|---|
| Screenshot upload | Upload a broker screenshot; OCR + AI extract the trade. | Yes | Yes | Yes |
| Confirm before extraction | Preview the image and confirm it is a trade screenshot. | Yes | Yes | Yes |
| Broker choice | Indian mode asks for the broker so extraction reads the right layout. | Yes | Yes | Yes |
| Processing states | Uploading, queued, processing, completed, failed. | Yes | Yes | Yes |
| Fast extraction | Gemini calls are hedged: if there is no answer after 8 seconds a backup request is sent, and both are abandoned at 25 seconds (previously 45 seconds x 2). The OCR job starts with no queue delay. | Yes | Yes | Yes |
| Cancel | Cancelling at any point, including before the server returns a job id, aborts the request cleanly; aborted requests are not reported as errors. | Yes | Yes | Yes |
| Bounded waiting | Client polls every 2 seconds for the first 30 seconds, then every 4 seconds, and stops after 10 minutes with a "taking longer than expected" message and retry. A job in progress is remembered for up to 12 hours. Server reaps stalled jobs after 8 minutes. | Yes | Yes | Yes |
| Friendly errors | Upstream AI errors are translated into plain messages, never raw provider text. | Yes | Yes | Yes |
| Non-trade rejection | Non-trade images are rejected without saving anything or using quota. | Yes | Yes | Yes |
| Multi-trade extraction | One screenshot with several trades becomes several entries. Each trade can be saved separately, now or later; deleting a saved trade frees its slot; a screenshot can never yield more trades than it held. Re-uploading a screenshot with unsaved trades reopens it. "Save all" never saves a partial batch when some trades are missing fields. | Yes | Yes | Yes |
| Review before save | Correct extracted fields before saving; confidence score shown. | Yes | Yes | Yes |
| Manual entry | Type a trade in when there is no screenshot. | Yes | Yes | Yes |
| Trade fields | Instrument, buy/sell, size, entry, exit, stop loss, take profit, P&L, commission, swap, date, session, strategy, notes, risk:reward. | Yes | Yes | Yes |
| Psychology fields | Entry basis (plan / emotion / impulsive), mood 1-5, confidence 1-5, emotion tags, mistake tag, lesson, would-retake, self-rated quality. | Yes | Yes | Yes |
| Setup checklist in the form | Pick a saved setup, tick the rules followed, get a setup score. | Yes | Yes | Yes |
| No duplicates on retry | Each create sends an Idempotency-Key; a retried request returns the original result. Client timeout (20s) is above the server deadline. | Yes | Yes | Yes |
| Honest save result | The server replies as soon as the trade is committed; streaks, notifications, and onboarding run afterwards. A save with no answer is re-sent with the same key; if it still cannot be confirmed, the user sees "couldn't confirm" rather than a false "Request timed out". | Yes | Yes | Yes |
| Shared validation | Forex and Indian forms and the API use the same validation and profit helpers (prices, risk:reward, option contracts, positive values). | Yes | Yes | Yes |
| Instant Mind reward | After a journal save, a small reward shows how the entry moved the Mind Score (see 9.10a). | Yes | Yes | Yes |
| Snap your trade | The main way in on the + sheet: photo of the broker screen → trade filled in. | Yes | Yes | Yes |
| Quick log | A trade in five taps: instrument, long or short, result (money or R), one emotion, "followed my plan?". For when there is no screenshot. | Yes | Yes | Yes |
| One shared form | One form for Add and Edit, Forex and Indian (TradeForm), with one shared list of moods, emotions and mistakes. The market switcher is hidden on Add and Upload. | Yes | Yes | Yes |
| Smart defaults | Remembers the last instrument, size and setup. | Yes | Yes | Yes |
| Checklist carry-over | Rules ticked on the pre-trade checklist are already ticked in the log. "Log anyway" and a real "Skip" appear below 80%. | Yes | Yes | Yes |
| Calm reward sheet | After every save, a "Logged" sheet: a check, a haptic, one line (no confetti). Shows the AI Loss Debrief on a losing trade for Pro and Elite. | Yes | Yes | Yes |
| Indian extraction | Tickers are picked from NSE's stock list with a name-to-ticker resolver, never from the AI's memory. When the first read looks wrong, a second careful read runs on Gemini 3.8 Flash (TRADE_VISION_ESCALATION). The stock name is shown as printed under the ticker. The upload page tells Indian traders what a screenshot can and can't fill in. | Yes | Yes | Yes |
| Slow uploads | A slow upload is retried once (CLOUDINARY_UPLOAD_TIMEOUT_MS 45 s per try, UPLOAD_REQUEST_TIMEOUT_MS 100 s overall), and a failure is explained plainly. | Yes | Yes | Yes |
| Free reads display | Free shows AI screenshot reads used this month; at the limit a calm card offers "Type it in instead" first and "See plans" second. | Yes | Yes | Yes |

### 9.5 Trade Journal

| Feature | What it does | Web | Android | iOS |
|---|---|---|---|---|
| Trade log | All trades, newest first, with keyset ("load more") paging and virtualised rows for long histories. | Yes | Yes | Yes |
| Search and filters | Server-side: symbol prefix search, LONG/SHORT, date (an ISO date in search acts as a date filter), result, strategy, session. | Yes | Yes | Yes |
| Period totals | Header totals cover the whole filtered period, not only loaded rows. | Yes | Yes | Yes |
| Trade detail | Every field, the screenshot, psychology, checklist. | Yes | Yes | Yes |
| Edit trade | Fix anything after saving. | Yes | Yes | Yes |
| Delete and restore | Soft delete with restore. Analytics update right away. | Yes | Yes | Yes |
| Status badge | Processing, completed, or needs review. | Yes | Yes | Yes |
| Separate journals | Forex and Indian trades are separate. | Yes | Yes | Yes |

### 9.6 Setups And Checklists

| Feature | What it does | Web | Android | iOS |
|---|---|---|---|---|
| Setup builder | One shared builder for both markets. Starter templates: Breakout, Pullback, Reversal. Up to 50 setups per market, 20 rules each. | Yes | Yes | Yes |
| Reference images | Attach example chart images to a setup. | Yes | Yes | Yes |
| Setup score | Percentage of the setup's rules followed on a trade. | Yes | Yes | Yes |
| Safe history | Editing or deleting a setup never changes old trades; each trade keeps a copy of the rules it was scored on. | Yes | Yes | Yes |
| Pre-trade checklist | Tick rules before trading; gives a confidence grade (A+, Moderate, Low). | Yes | Yes | Yes |
| Psychology checklist | Flowchart and problem grid for Impulse, Fear, Revenge, Overconfidence, Overtrading, Loss Aversion. | Yes | Yes | Yes |
| Live checklist notification | A notification with up to 8 rules you can tick from the shade; survives reboot. | No | Native | No |
| Checklist reminder | Reminder at a chosen time, every day or weekdays. Web saves the setting only. | Settings only | Native | Native |
| Checklist history | Every completed checklist is stored to show the habit over time. | Yes | Yes | Yes |
| Rule-by-rule results (Pro and up) | Under each setup rule: money made when it was followed and lost when it was skipped. Last 90 days, shows once a setup has 5 trades; renaming a setup or rewording a rule starts it from zero (GET /api/setups/rule-stats). | Yes | Yes | Yes |

### 9.7 Dashboard

Home, top to bottom. All on Web, Android, and iOS; the Indian dashboard is the same page with Indian data.

| Block | What it does |
|---|---|
| Next best action | One hero card with the single most useful next step (calmer order below it). |
| Pre-market Plan (Pro and up) | Made the first time Home opens each day, once per market: what to avoid today and three rules, built from the trader's own losses (needs 15 trades in the last 60 days; says so if no costly pattern shows). Code finds the patterns; the AI only phrases them. |
| Mind Score card | Score, level, and latest win; opens /progress. |
| Performance | Net P&L (counts up) and the equity curve. |
| Today's plan | Always 3 rows: 1. Fix your biggest leak, 2. Protect discipline (checklist, then today's log), 3. Close the loop (reflect, then coach or lesson). Personalised once there are 5 trades. Badge reads "N of 3 done" or "Day closed". On weekends and exchange holidays it becomes "This week's review" (marketDay on the dashboard snapshot). Indian wording uses the 09:15 open and 15:30 close. Some rows open /coach?ask=..., which pre-fills the question without sending. |
| KPIs | Win rate, average trade, average win/loss, discipline streak (opens /streaks). |
| What to improve | Biggest leak from the user's data. |
| AI coach card | One coach card: Biggest Leak, Biggest Edge, Blind Spot, Priority Action, with "Ask coach". Empty AI fields are hidden, never filled with stand-in text. |
| AI Coach Feed | Ranked coaching insights (#coach-feed). Forex from /analytics/ai-coach-feed, Indian from the Indian intelligence summary. The old /analytics/ai-coach, /indian-market/analytics/ai-coach, and Indian intelligence module routes now redirect here. |
| Banners | RescueBanner in the header. At most one banner and one upsell prompt per session. |

Live micro-animations (Home and across the app): KPI and P&L count-up, staggered entrance on Home and Journal, streak flame flicker, coach sparkle, tab-icon pop, a ring on the Log button, floating empty states, and a toast that slides in with a drawn check. All are off under prefers-reduced-motion.

### 9.8 Analytics

Overview plus eight sections (the AI coach feed moved to Home, see 9.7). All are cached server-side (45-120 seconds) and refreshed when trades change.

| Section | Route | What it shows |
|---|---|---|
| Overview | /analytics | Wins, losses, profit, average trade, weekly P&L, best/worst pairs, strategy league, session/time, risk:reward, distribution, calendar P&L, drawdown |
| Psychology | /analytics/psychology | How mood, confidence, emotions affect results |
| Self-awareness | /analytics/self-awareness | Self-rated vs system-rated trade quality |
| Psychology cost | /analytics/psychology-cost | Money lost to emotions, mistakes, broken rules |
| Trading DNA | /analytics/trading-dna | Strengths, weaknesses, best setup/session, risk style |
| Patterns | /analytics/patterns | Streak, session, day, mood, setup-score patterns |
| Mistakes | /analytics/mistakes | Most repeated mistakes and their cost |
| Discipline | /analytics/discipline | Discipline trend and modules |
| AI insights | /analytics/ai-insights | Plain-English insights from the journal |
| Indian analytics | /indian-market/analytics | Same, plus a P&L breakdown (brokerage, taxes) |
| P&L without mistakes (Pro and up) | /analytics | What P&L would be without trades driven by costly emotions or mistakes (GET /api/analytics/pnl-breakdown) |
| Psychology breakdown, session card | /analytics | Where the money goes by emotion and mistake, and which session pays |

All sections are available on Web, Android, and iOS. With no trades yet, Analytics shows one early empty state instead of many empty cards. Elite can download Analytics as a PDF.

Insights (/intelligence) is the hub for Analytics and every report: it opens on one focus, then strengths, then leaks shown as money to keep, and answers five plain questions from the trader's own trades. A Reports hub lists Weekly report, Report Card, Execution report, Monthly review and Coach Letter, each with its plan.

### 9.9 Psychology And Discipline

| Feature | What it does | Web | Android | iOS |
|---|---|---|---|---|
| Discipline page | Discipline score, trend, strongest habit (both markets). | Yes | Yes | Yes |
| Psychology timeline | Day-by-day and week-by-week mindset with a growth summary. | Yes | Yes | Yes |
| Revenge and tilt detection | Flags revenge trading and tilt patterns. | Yes | Yes | Yes |
| Self-awareness score | How honestly the user rates their own trades. | Yes | Yes | Yes |
| Psychology cost | Cost of FOMO, revenge, fear, greed, and broken rules. | Yes | Yes | Yes |

### 9.10 Streaks

| Streak | Counts | Rule |
|---|---|---|
| Journal | Calendar days | A day counts if you log a trade or tap "No Trade Today" |
| Checklist | Trading days | A day counts if you used the checklist |
| Rule | Consecutive trades | Trade's setup score is at or above the threshold (default 70, user can change) |

- A reflection or a planned day off ("No Trade Today") keeps the journal streak.
- Grace: a streak of 7 or more that misses exactly one day can be recovered, at most once every 30 days.
- Milestones: 3, 7, 14, 30, 60, 100, 180, 365.
- Push: "streak at risk" at 21:00 IST for streaks of 3 or more; "streak broken" for streaks of 7 or more. Copy never shames.
- Days use IST day keys.
- Page /streaks shows milestones, a 12-week calendar, and the checklist streak. Available on all platforms.

### 9.10a Mind Score (/progress)

A 0-100 score of trading psychology only. It never uses P&L. Rebuilt from completed trades in both markets plus daily reflections. Not gated by plan; available on Web, Android, and iOS. Switched by MIND_PROGRESS_ENABLED (API returns 404 when off).

| Feature | What it does |
|---|---|
| Score | Five weighted parts (emotional, discipline, recovery, self-awareness, journaling). Formula in 12.11. Unlocks after 3 journaled days. |
| Why it moved | Each change lists its reasons. Lifts: calm after a loss, plan followed, clean entries, sat out, rule kept, positive or honest tags, reflection done, journal logged. Slips: revenge, tilt after a loss, negative tag, impulsive entry, plan missed, rule broken, overconfidence. |
| Levels | Lv1 Rookie Mind (0), Lv2 Aware Trader (30), Lv3 Focused Trader (50), Lv4 Disciplined (70), Lv5 Calm Pro (85), Lv6 Mind Master (95). Up as soon as a line is crossed; down only 3 points below it. |
| Mind Wins | Milestones: score is live, calm under pressure, zero-revenge week, a tag halved, psychology cost halved, best plan run (3, 5, 7, 10, 14, 21, 30 days), best self-awareness, honest journal (20, 50, 100 entries), target completed, level-ups. |
| Weekly target | One 7-day target that needs 5 clean days. Presets: avoid a tag, follow a rule, stop after N losses, tag every trade, plan days. Status: active, completed, expired. The app suggests targets. |
| Instant reward | After each journal save, a small reward shows what the entry did (GET /mind-progress/micro). |
| /progress page | Score hero with headline and insight, chart, levels ladder, and "What your score is made of - Psychology only, never P&L". |
| Home card | MindScoreCard on Home opens /progress. |
| Optional AI insight | Plain-English read of the score (MIND_PROGRESS_AI_ENABLED). Free users are subject to the daily AI budget; Pro skips that check. |
| Push | Finalised at 08:00 in the user's local time. At most one Mind push per day, never for a slip, a score drop, or a missed day. Priority: level-up, then a win (no older than 3 days), then the first report; otherwise "target near" (one clean day short) or a Monday "fresh start" for recent journalers without a target. Can be turned off (mindProgress preference). |

The push carries data.screen "mind-progress" and deliberately no deepLink: shipped builds without /progress ignore it, and current builds map it to /progress.

### 9.11 Intelligence Hub, Trading DNA, And AI Coach

| Feature | What it does | Web | Android | iOS |
|---|---|---|---|---|
| Intelligence Hub (/intelligence) | Five questions: What makes me money? What costs me money? What should I improve? How am I evolving? What should I do now? | Yes | Yes | Yes |
| Trading DNA report (/trading-dna) | AI report for 30, 90, or 365 days. Generated in the background; can be regenerated once every 24 hours. Quarterly comparison. | Yes | Yes | Yes |
| Share Trading DNA | Public share card at /trading-dna/share?token=. | Yes | Yes | Yes |
| AI coach feed | 5-15 ranked insights from 5 rule-based generators. | Yes | Yes | Yes |
| Locked states | Each module says how much more data it needs instead of guessing. | Yes | Yes | Yes |
| Indian intelligence | Six modules: Trading DNA, Patterns, Risk Patterns, Psychology Cost, Self-Awareness, AI Coach. | Yes | Yes | Yes |

Unlock thresholds and formulas are in section 12.

### 9.12 AI Coach Chat (/coach)

| Feature | What it does | Web | Android | iOS |
|---|---|---|---|---|
| Chat | Streaming answers grounded in the user's last 20 trades, streaks, last 7 reflections, latest weekly report, analytics, psychology, and DNA. | Yes | Yes | Yes |
| Conversations | List, new session, rename, delete. | Yes | Yes | Yes |
| Anchored chats | Start from an insight, a trade, a reflection, a weekly report, the dashboard, or freeform. "Ask coach" buttons open the chat with that context. | Yes | Yes | Yes |
| Quick prompts | Suggested questions, on one row. | Yes | Yes | Yes |
| Pre-filled question | /coach?ask=... fills the composer without sending (used by Today's plan). | Yes | Yes | Yes |
| Mobile layout | Below 820px only the list or the chat shows; the chat goes full screen over the tab bar. Android back or Escape returns to the list. Page behind is scroll-locked; the chat follows the on-screen keyboard. 16px auto-growing composer, full-width replies, auto-scroll while streaming, relative timestamps. | Yes | Yes | Yes |
| Quota pill | One question count. Free: 5 per ISO week. Starter 10, Pro 40, Elite 80 per day, with monthly ceilings of 150 / 400 / 700 (HTTP 402 COACH_DAILY_LIMIT), plus a 20 per minute rate limit. Out of quota → a clear paid-limit message naming the plan that lifts it. | Yes | Yes | Yes |
| Coach panel | A side panel opened from "Ask coach" on Home, with starter questions. Short connection drops are ridden out; when the coach can't answer, the chat stays calm and heals itself. Answers never show internal field names. | Yes | Yes | Yes |
| Honest failures | Each failure has a specific message (bad request, blocked, busy, empty response, unavailable, stream errors). | Yes | Yes | Yes |
| Automatic refund | If the AI fails to answer, the question is not counted. Blocked and invalid questions are not refunded. | Yes | Yes | Yes |
| Retry in place | Retry re-asks the same question; the failed pair is marked superseded and never counts. Hidden when out of quota or blocked. | Yes | Yes | Yes |

Coach rules: never invent numbers, no signals, end with one action, at most 6 paragraphs. Question length up to 1,200 characters; last 10 turns of history; context snapshot up to 60 KB, cached 5 minutes.

### 9.13 Missions (/missions)

| Feature | What it does |
|---|---|
| Categories | Risk, Discipline, Psychology, Journal, Strategy |
| Examples | 1% Risk Discipline, Stop Loss on Every Trade, Protect Your Daily Limit, Risk:Reward Discipline, No Revenge Trades (14 and 30 days), No FOMO Trades, Calm Mindset, Checklist Every Trade, Rule Adherence Streak, A+ Setups Only, 14/30-Day Journal Streak, Daily Reflection Streak, Lesson in Every Loss, 4 Weekly Reviews |
| Limits | At most 3 active missions |
| Progress | Updated automatically by trades, reflections, and weekly reports; evaluated nightly at 21:30 IST with reminders at 07:30 IST |
| Recommendations | Rule-based picks for the user's weakest area, with optional AI-written copy |
| Plans | Free and Starter: the basic set (8). Pro: all 21. Elite: all 21 plus own missions (write a habit with a target, POST /api/missions/custom). Locked templates show "Unlock with Pro" or "Unlock with Elite" |
| What counts | Trade missions update on every save, including screenshot batches and Indian trades; day missions are checked the evening after each day. The list refreshes after a save |
| History | Completed and archived missions |

Available on Web, Android, and iOS. Reached from You, the sidebar, the More sheet and the drawer.

### 9.14 Reflection And Reviews

| Feature | What it does | Web | Android | iOS |
|---|---|---|---|---|
| Evening reflection | 30-second check-in: followed plan (yes / partly / no / no trades), mood 1-5, confidence 1-5, would repeat, a 280-character improvement note. An AI line responds (with a fixed fallback). Can be skipped. | Yes | Yes | Yes |
| Weekly report (/weekly-reports) | Performance breakdown, psychology read, next-week checklist. Placeholder AI output is visibly labelled. Can be generated on demand (throttled). | Yes | Yes | Yes |
| Weekly report reminder | 09:00 IST reminder (never calls AI by itself). | Yes | Yes | Yes |
| Morning mentor | 07:00 local message setting the focus for the day; also shown in the inbox. Basic on Free and Starter, personalised on Pro, advanced on Elite. Leak priority shows its money sign, one market only. | Yes | Yes | Yes |
| Report Card (/report-card, Starter and up) | A one-page image of a month in one market, ready to keep or share. | Yes | Yes | Yes |
| Execution report (/execution-report) | How trades were run: overview on every plan; by setup and session plus stop and target adherence on Pro; trade by trade on Elite. | Yes | Yes | Yes |
| Monthly review (/monthly-review, Elite) | A finished month against the month before, what emotions cost, and a plan for next month. One per finished month per market; up to 2 minutes (the user can leave the page); 3 AI tries a day; a review stays readable after a plan change. | Yes | Yes | Yes |
| Coach Letter (/coach-letter, Elite) | A personal letter on the month: what went well, what cost money, one focus for next month. Every number must come from the month's facts (otherwise a plain fallback letter is shown); money is written as -$629 or INR 4,949, never in words. One per finished month per market; PDF download. | Yes | Yes | Yes |
| Weekly report | Basic on Free and Starter, full on Pro, deep week-on-week review on Elite. AI wait times shown match the real timeouts. Elite can download it as a PDF. | Yes | Yes | Yes |

### 9.15 Notifications

| Feature | What it does | Web | Android | iOS |
|---|---|---|---|---|
| Inbox (/notifications) | All messages sent to the user, including Morning Mentor. Reachable from the sidebar footer, the More sheet, and the avatar drawer (previously only from a push). | Yes | Yes | Yes |
| Local-time scheduling | Morning mentor (07:00), reflection (19:30), streak protector (21:00), and Mind Score (08:00) fire in the user's own timezone. The app sends the device's IANA timezone when it registers for push; the default is Asia/Kolkata. Session reminders use each market's own timezone, so DST is handled, and skip the user's weekend and night. | Yes | Native | Native |
| Delivery policy | Each type has an expiry (session reminder 30 min, mentor and reflection 3 h, streak 2 h, mission 6 h, risk alerts 1 h, others 24 h). Reminders replace each other instead of stacking. Stale queue jobs are dropped. At most 6 pushes per local day; risk alerts, OCR results, support, payment, and system messages are exempt. Promotional messages (renewal, win-back, free-tier) only go out 09:00-21:00 local. | Yes | Native | Native |
| Push | Alerts when the app is closed (FCM; iOS via APNs). Taps open the right screen. | No | Native | Native |
| Smart coach alerts | 8 rules (see 11.8). Deduplicated, respect quiet hours. | Yes | Yes | Yes |
| Scheduled reminders | Sessions, reflection, streak, weekly, mentor, missions. | Yes | Yes | Yes |
| Quiet hours | Default 22:00-07:00 Asia/Kolkata, user-adjustable. | Yes | Yes | Yes |
| Preferences | Turn each category on or off, including daily loss warning, Mind Score, and promotions (new), and streak protection, evening reflection, and support updates (these were silently dropped before). | Yes | Yes | Yes |
| Android channels | 8 notification channels. | - | Native | - |

### 9.16 Settings (/settings, /profile redirects here)

Sections, top to bottom:

- Profile card with plan and admin pills.
- Account: name, email, sign-in method, member since, last login.
- Subscription: plan, status, expiry, lifecycle notice. Buttons: Upgrade plan, Manage subscription (Google Play page on Android, Apple sheet on iOS), Change plan.
- Appearance: Dark, Light, or System (also a toggle in the desktop sidebar).
- Notifications, three pages:
  - Notification settings (/settings/notifications): reminders, trade alerts, quiet hours.
  - Checklist reminder (/settings/checklist-reminder).
  - Trading limits (/settings/trading-limits): per market, a daily loss limit (positive amount, 2 decimals) and max trades per day (1-100). Blank clears a limit. Limits never block a trade; they drive trade alerts at 80% and 100% of the daily loss limit (net of wins) and on reaching max trades, and the "Protect Your Daily Limit" mission.
- Shortcuts: Analytics, Upload a trade, Weekly reports, switch market.
- Help: Replay app tutorial, Help and support.
- Your data: CSV export, one file per market (edgecipline-{forex|indian}-trades-YYYY-MM-DD.csv). Downloads on web; opens the share sheet in the app. PDF export of reports is Elite (Weekly report, Analytics, Coach Letter).
  - Forex columns: Date, Pair, Direction, Lot size, Entry, Exit, Stop loss, Take profit, Profit, Commission, Swap, Broker.
  - Indian columns: Date, Symbol, Segment, Instrument, Option type, Strike, Expiry, Direction, Quantity (lots), Lot size, Entry, Exit, Stop loss, Target, P&L (INR), Brokerage, Exchange.
  - Both: Session, Strategy, Setup, Setup score %, Risk:reward, Entry reason, Mood, Confidence, Emotions, Mistake, Lesson, Would take again, Trade quality, Notes.
- Delete account.

Plan labels: Free, Starter, Pro, Elite (the sidebar and Settings show the real plan name; never "Premium"). Old 3-month and 6-month Pro buyers show as Pro. Statuses: Active, Inactive, Expired, Trial.

### 9.17 Support And Feedback

| Feature | What it does | Web | Android | iOS |
|---|---|---|---|---|
| Help center (/support) | Public, works when logged out. Articles at /support/article?slug=. | Yes | Yes | Yes |
| Support assistant | Retrieval only: suggests help articles, never writes its own answers. On a feature page it first offers "About this page: How X works". | Yes | Yes | Yes |
| Feature articles | One "How X works" article per guided feature (19), built from the same guide text and seeded idempotently (backend/scripts/seedKnowledgeBase.js). | Yes | Yes | Yes |
| Priority support (Elite) | Elite tickets sort first in the admin queue. | Yes | Yes | Yes |
| Tickets | Create, reply, attach screenshots, reopen, rate satisfaction; duplicate suggestions. Resolved tickets auto-close after 7 days. | Yes | Yes | Yes |
| Floating support widget | Laptop and desktop only (hidden on phones and in the native apps), on every screen except auth, admin, onboarding, support. Pages get room at the bottom so the bubble never covers the last button. | Yes | No | No |
| WhatsApp contact | Tap to chat with the team. | Yes | Yes | Yes |
| Issue reports | Legacy bug reports (redirect to tickets), with OCR snapshot and fix notification. | Yes | Yes | Yes |
| Feedback | Suggestions and ratings. | Yes | Yes | Yes |

### 9.18 Admin Console (Internal, Web Only, Removed From Mobile Builds)

| Area | What it does |
|---|---|
| Login | Separate admin login with its own secret and session cookie |
| Dashboard | Users, trades, revenue, growth, platform health |
| Users | Search, plan, status, extend subscription or trial, remind, delete |
| Expired users | Follow-up list |
| Trades | Any user's trades, extraction logs, debug |
| Payments | Razorpay, Play, Apple payments; status; manual activation |
| Promotions | Overview, redemptions, campaigns, coupons, influencers |
| Feedback and issues | Review and update status |
| Support | Tickets (assign, status, priority, tags, audit, user context), knowledge base articles, agents (support roles re-checked on every request) |
| Notifications | Analytics, queue metrics, history, custom push |
| Missions | Template CRUD, assign, analytics, seed |
| Monitoring | Cache health, auth cache metrics, notification analytics |

### 9.19 Paid Plan Features (Strategy Build, December 2026)

| Feature | Plan | Where | What it does and its limits |
|---|---|---|---|
| AI Leak Scan | Free (everyone) | /leak-scan | Upload last month's P&L screenshots (up to 10) and see what emotions cost in money. Needs 5 trades; one scan every 30 days; saved journal trades from the last 30 days are added without AI. Everyone sees the total; Pro and Elite see each leak's cost, and the Pro price is shown next to what the leaks cost |
| P&L without mistakes | Pro | Analytics | "Without revenge trades you'd be +X, not -Y". Updates with every trade |
| Tilt Guard | Pro | After a save | After 2 losses in a row (trade dated within 24 h), shows what the next trade usually did the last 5 times (needs 3 past streaks, else a general warning). Up to 3 a day per market |
| AI Loss Debrief | Pro | "Logged" sheet and the trade | Two lines on every losing trade: why, and what next. Pro 15 a day / 200 a month, Elite 25 / 350; after that a simpler debrief from the user's numbers |
| AI Pre-market Plan | Pro | Home | See 9.7. One AI plan per market per local day |
| Rule-by-rule setup results | Pro | Setups | See 9.6 |
| Report Card | Starter | /report-card | See 9.14 |
| Monthly review | Elite | /monthly-review | See 9.14 |
| Coach Letter | Elite | /coach-letter | See 9.14 |
| PDF export | Elite | Weekly report, Analytics, Coach Letter | Download as PDF (frontend/features/export/reportPdf.js) |
| 30-Day Discipline Programme | Elite | Top of /missions | Four guided weeks. A new week opens every 7 days; unfinished weeks stay open ("Catch up"). Nothing to tick: saved trades (including screenshots) and reflections count by themselves, only after a week opens (back-dated trades don't count). Missing a day never resets progress. Finish all 4 weeks within 45 days or it ends (it can be restarted). Pauses if Elite lapses and keeps progress. Finishing earns the 30-Day Discipline badge |
| Mentor Share | Elite | /mentor-share (owner), /mentor (viewer) | A read-only link for a mentor: last 90 days, up to 100 trades and the last 4 weekly reports. 7, 30 or 90 days; up to 3 links at once; can be turned off any time (a revoked link returns 404) |
| Own missions | Elite | /missions | Write a habit with a target |
| Trading DNA compare | Elite | /trading-dna | 30 / 90 / 365-day reports side by side: how you changed |
| Founding Member badge | Any paid | Settings, Plans page | First 200 paying buyers; numbered badge, price locked 6 months |

Rewards stay about discipline (rules followed, journaled, sat out on purpose), never trade count or winning; celebrations are calm.

## 10. Information Architecture

### 10.1 Route Map

| Group | Routes |
|---|---|
| Entry | / (redirects to /login, /accept-terms, or dashboard) |
| Auth | /login, /register, /forgot-password, /verify-otp, /reset-password, /accept-terms |
| Onboarding | /onboarding (?step=) |
| Dashboard | /dashboard, /indian-market/dashboard |
| Journal | /trades, /trades/view?id=, /trades/edit?id=, /add-trade, and Indian equivalents under /indian-market/ |
| Upload | /upload-trade, /indian-market/upload-trade (legacy /upload is unlinked) |
| Setups and checklist | /setups, /indian-market/setups, /checklist, /checklist/psychology, /checklist/notification-settings |
| Analytics | /analytics and 8 sub-routes, /indian-market/analytics (/analytics/ai-coach and /indian-market/analytics/ai-coach redirect to Home) |
| Insights | /intelligence (hub), /indian-market/intelligence, /execution-report, /monthly-review, /report-card, /coach-letter, /leak-scan, /mentor-share |
| You | /you (tabs), /progress, /streaks, /reflection, /missions |
| Plans | /pricing (plan preselected by ?plan=) |
| Mentor view | /mentor?token= (public, read-only, no app chrome) |
| Mind Score | /progress |
| Discipline | /discipline, /indian-market/discipline, /psychology-timeline, /streaks |
| Intelligence | /intelligence, /indian-market/intelligence, /indian-market/intelligence/<module> (redirects to Home), /trading-dna, /trading-dna/share?token= |
| Coach | /coach |
| Habits | /missions, /reflection, /weekly-reports?market= |
| Inbox | /notifications |
| Account | /settings, /settings/notifications, /settings/checklist-reminder, /settings/trading-limits, /profile (redirect) |
| Support | /support, /support/article, /support/tickets, /support/tickets/new, /support/tickets/detail, /issues (redirect) |
| Legal | /terms, /privacy-policy, /delete-account |
| Referral | /r?ref=<slug> and /r/<slug> |
| Admin (web) | /admin/login, dashboard, users, expired-users, trades, payments, promotions, feedback, issues, monitoring, support, support/articles |
| Not found | Custom 404 page |

Plans have their own page, /pricing, with the four tier cards and "Compare all features". Every upgrade button in the app links there with the plan preselected; the pay modal only confirms and pays.

### 10.2 Navigation

- Four places everywhere: Home, Journal, Insights (Analytics and every report), You (Mind Score, streaks, reflections, missions). Source: frontend/features/shared/navigation.js and navMatch.mjs.
- Desktop sidebar (AppSidebar, 1024px and wider): 248px wide from 1280px, a 72px icon rail from 1024px to 1279px (logout and theme stay in the rail). Top: brand, "Log trade", then the four places; tools: Checklist, Setups, Coach, Missions; footer: Notifications, Settings, Help, theme toggle, Log out, and the real plan name.
- Phone bottom nav, the same in both markets: Home, Journal, + Log (raised), Insights, You. The + sheet leads with "Snap your trade", then Quick log and the full form. More sheet and drawer add Checklist, Setups, Coach, Missions, Notifications, Settings, Help.
- Paid features show a plan label (Starter / Pro / Elite) next to their name; a padlock always means a paid plan, while missing data shows progress instead of a lock.
- Bottom nav is hidden on auth, legal, admin, support, add-trade, and upload screens.
- Avatar drawer (MobileUserDrawer): profile (initials avatar, name, Pro/Free pill, email), a tile grid of sections, Market switcher, account rows (Notifications, Settings, Help and Support), a payment slot, and Sign out. Escape or Android back closes it.
- Android back button is handled natively.
- Android 12+ splash shows the brand background with a blank icon, so the logo is drawn once (by the in-app opener) and does not jump.
- Offline banner when the network drops.

## 11. User Flows

### 11.1 New User

1. Open app → session check → login screen.
2. Register with email (OTP) or Google / Apple.
3. Accept Terms and Privacy.
4. First-login welcome (3 slides) → guided onboarding: market → about you → first trade → free Leak Scan → first leak in money.
5. Land on Home of their market: one next-best-action hero.
6. Log more trades; locked insights unlock as data grows.
7. Daily loop (Today's plan on Home): morning mentor → checklist before trading → log trades (instant Mind reward) → evening reflection; the Mind Score updates and its daily push arrives at 08:00 local.
8. Weekly loop: weekly report → pick a mission → act on the priority action.

### 11.2 Screenshot Upload

1. Tap Add → choose market (and broker in Indian mode).
2. Pick image → preview → confirm.
3. Server checks quota before spending any OCR/AI call, stores the image, queues an OCR job.
4. Pipeline: Google Vision OCR → Tesseract fallback → Gemini Vision → text-AI fallback.
5. Client polls every 2s for 30s, then every 4s (up to 10 minutes); stalled jobs are reaped by the server. Pro users are capped at 50 uploads per day.
6. Review one or more extracted trades, fix fields, add psychology and checklist. Trades from one screenshot can be saved together or one at a time.
7. Save (with idempotency key) → quota charged → reply right after the commit → journal, analytics, streaks, and Mind Score refresh.

### 11.3 Manual Trade

1. Log Trade → enter core fields → optional setup and checklist → psychology, mistake, lesson, notes → save → analytics update.

### 11.4 Coach Chat

1. Open /coach or tap "Ask coach" on an insight, trade, reflection, or report.
2. Ask a question → quota checked → answer streams.
3. On failure: specific message, question refunded, Retry re-asks in place.
4. Free user out of quota → upgrade prompt. Pro user past 40 questions in a day → "come back tomorrow" message.

### 11.5 Upgrade - Web

1. Tap a lock ("Unlock with Pro") or "See plans" → /pricing opens with that plan preselected (Starter, Pro or Elite).
2. Optional coupon → server quote and reservation → Razorpay checkout (UPI, card, net banking).
3. Client verifies; Razorpay webhook confirms → the tier is recorded (ledger) → every plan-gated screen refreshes. A new Starter buyer also gets the 7-day Pro taste. The first 200 paying buyers become Founding Members.

### 11.6 Upgrade - Android

1. PlayBillingPaywall → Google Play purchase sheet (purchase bound to the account).
2. App sends the purchase token → server re-reads state from Google → acknowledges → playEntitlementExpiry set → Pro.
3. Renewals, cancellations, grace, hold arrive by real-time developer notifications; a 30-minute sweep acknowledges anything missed. The app reconciles on launch and resume.

### 11.7 Upgrade - iOS

1. AppStorePaywall → Apple purchase sheet (appAccountToken binds it to the account).
2. App sends the signed transaction → server verifies up to Apple Root CA G3 → appStoreEntitlementExpiry set → Pro.
3. Renewals, refunds, revocations arrive by App Store Server Notifications V2. Restore purchases is supported.

### 11.8 Expiry And Rescue

1. Rescue touchpoints at D-7, D-3, D-1, D0 (banner, push, email).
2. Razorpay expiry is applied hourly; the user keeps all data and returns to the free limits.
3. Post-expiry touchpoints at D+3, D+7, D+14 with an easy way back.

### 11.9 Account Deletion

1. Settings → Delete account → confirm (Apple users confirm with Apple on iOS).
2. Account disabled and sessions revoked → Firebase user deleted → every user-owned collection purged → store subscription rows detached (not deleted) so tokens cannot be reused → user record deleted last → images removed.
3. Payment and webhook records are kept for legal reasons.
4. A live store subscription is not cancelled by deletion; the user is pointed to the store's cancel page.

### 11.10 Referral

1. Visitor opens edgecipline.com/r/<slug> → attribution recorded → /register?ref=<slug> → attribution stored on the user.

### 11.11 30-Day Discipline Programme (Elite)

1. /missions → "Start the programme" (the "How it works" panel explains the rules).
2. Week 1 opens. Saving trades (typed or screenshot) and reflections fill it; nothing to tick.
3. Every 7 days a new week opens; behind → "Catch up" shows the real deadline.
4. Finish all 4 weeks within 45 days → 30-Day Discipline badge. Miss the 45 days → it ends; start again any time.
5. If Elite lapses the programme pauses and keeps progress; leaving is a confirmed choice.

## 12. Scoring And Formula Reference

### 12.1 System Trade Quality (backend/utils/tradeEvaluation.js)

| Factor | Points |
|---|---|
| Setup score (0-100 adherence x 0.4) | 40 |
| Entry basis (plan beats emotion beats impulsive) | 20 |
| Emotion (mood, emotion tags) | 20 |
| Would retake | 10 |
| Confidence | 10 |

Score = earned points / possible points x 100. Great = 70 or more. Average = 45-69. Poor = below 45. Missing fields are excluded from the possible points rather than scored as zero.

### 12.2 Self-Awareness

Compares the user's own Great / Average / Poor rating with the system rating. Accuracy = matches / rated trades x 100, also per tier. Flags overconfidence (rates Poor trades as Great), underconfidence, outcome bias, and loss bias. Unlocks at about 15 rated trades.

### 12.3 Pattern Confidence (Trading DNA And Patterns)

| Trades in the group | Confidence |
|---|---|
| Fewer than 5 | Hidden |
| 5-9 | Low |
| 10-29 | Medium |
| 30 or more | High |

Trading DNA dimensions include session, instrument, mood, confidence, day of week, and entry basis (10 modules in code).

### 12.4 Psychology Cost

- Sums P&L lost on trades tagged with each emotion, mistake, or rule violation. A trade's full P&L is counted against every tag it carries.
- Produces a 0-100 cost score and the top 3 leaks.
- Psychology Score compares P&L from plan trades with emotional and impulsive trades, weighted by plan adherence.
- Unlocks at about 10 tagged trades.

### 12.5 Tilt And Revenge

- Tilt: 3 losses in a row.
- Revenge (smart alert): 3 losses within 4 hours.

### 12.6 AI Coach Feed

- Impact score = abs(P&L of the pattern) / total traded volume x 300, capped at 100.
- Filtered out: insights worth under USD 50 or based on fewer than 5 trades.
- Mix: about 70% problems, 30% strengths; no duplicate topics; 5-15 insights.
- Each insight has id, category, type, priority, impact score, title, insight, evidence, recommendation.

### 12.7 Intelligence Unlock Thresholds

| Question | Engine | Unlocks at |
|---|---|---|
| What makes me money? | Trading DNA + patterns | about 20 trades |
| What costs me money? | Psychology cost | about 10 tagged trades |
| What should I improve? | Self-awareness + discipline | about 15 rated trades |
| How am I evolving? | Psychology timeline | about 2 weeks of data |
| What should I do now? | Coach feed | about 10 trades |

Intelligence loads up to the 10,000 most recent trades and caches results for 90-120 seconds.

### 12.8 Smart Coach Alert Rules

1. Trade without a stop loss.
2. Setup score under 60.
3. Mood risk (trading in a poor mood).
4. Revenge trading (3 losses within 4 hours).
5. Overtrading.
6. Repeated mistake (same mistake 3 times in a week).
7. Daily loss warning.
8. Confidence reminder.

### 12.9 Reflection Weekly Score (0-100)

| Part | Weight |
|---|---|
| Plan adherence | 40 |
| Would repeat | 20 |
| Mood and confidence | 20 |
| Completion (days reflected / 7) | 20 |

### 12.10 Setup Score And Checklist Grade

- Setup score = rules followed / rules in the setup x 100.
- Rule streak threshold default 70.
- Smart alert below 60.
- Checklist grade: A+, Moderate, Low by share of rules ticked.

### 12.11 Mind Score (backend/utils/mindProgress.js)

| Part | Weight | Needs at least |
|---|---|---|
| Emotional | 25 | 3 emotion-tagged trades |
| Discipline | 25 | 3 trades with a setup |
| Recovery | 20 | 2 losses |
| Self-awareness | 15 | 2 plan reflections |
| Journaling | 15 | - |

- A part without enough data is left out and the other weights are rescaled; it is never scored as zero.
- Window: the last 14 days; recomputed 30 days back. Data older than 14 days is stale.
- The daily score is smoothed (alpha 0.35). One day can cost at most 4 points. A journaling day with no slip adds at least 1. No journal entry holds the score; it never decays from absence.
- A day counts at most 10 trades. Re-entering within 15 minutes after a loss counts as tilt.
- Unlocks after 3 journaled days. Level thresholds in 9.10a, with a 3-point drop buffer.
- Recomputed after each trade save and reflection, and finalised daily at 08:00 local.

### 12.12 Leak Scan, Tilt Guard, Pre-market Plan (backend/config/entitlements.js)

- Leak Scan: cost is plain maths (utils/leakScan.js). Held a loser = a loss at least 2x the median loss. Revenge = the next trade after a loss on the same pair at 1.5x the usual size (needs 3 trades of that pair). Overtrading = losing trades after 5 trades in a day.
- Tilt Guard: 2 losses in a row; looks at the next trade in up to 5 past streaks (needs 3), from the last 300 trades.
- Pre-market Plan: code finds danger patterns (a time window, a weekday, trades after the Nth of a day, one instrument) that carry a bigger share of losses than of trades; the AI only phrases them.
- Coach Letter and Monthly review: every number in the AI text must match a fact (rounding allowed); otherwise a plain letter from the same facts is shown. Money is written with the currency symbol and digits.
- Trading DNA: AI thinking is capped (GEMINI_THINKING_BUDGET_TRADING_DNA, default 1024) so the report is never cut off; a fallback report is labelled "Your numbers", never a made-up style.

## 13. Technical Architecture

### 13.1 Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js (static export), React, Tailwind 4 (most pages use scoped styles), framer-motion, Recharts (lazy), lucide-react |
| Data on the client | TanStack React Query v5 (stale 2 min, retry 1, no refetch on focus), 24h persisted cache for read-heavy queries, axios with retries, MarketContext for global state |
| Mobile | Capacitor 6 with firebase-authentication, app, haptics, keyboard, network, preferences, push-notifications, status-bar, Sentry |
| Custom native code | Android: ChecklistNotification, EdgeBilling (Play Billing 8.0.0), EdgeAuthStorage (Keystore AES-GCM). iOS: ChecklistNotificationPlugin, EdgeStoreKitPlugin (StoreKit), EdgeAuthStoragePlugin (Keychain) |
| Backend | Node 20, Express 5, Mongoose 9 (MongoDB), Redis (ioredis), BullMQ, node-cron, zod validation, helmet, multer + sharp + file-type, winston + morgan |
| AI | Google Gemini (default gemini-3.5-flash via GEMINI_MODEL / GEMINI_TRADE_MODEL); optional OpenAI gpt-4o-mini for text extraction. Every Gemini call is metered (AiUsage: feature, model, input/output/thinking tokens, ok, error, latency). Shared circuit breaker (utils/geminiCircuit.js, state in Redis): 5 transient failures in 60s skip Gemini for 60s, then one probe call; every feature uses its fallback meanwhile. Optional daily token budget: over it, free-tier AI falls back to deterministic output. Extraction calls are hedged (utils/geminiHedge.js). |
| OCR | Google Cloud Vision → Tesseract.js → Gemini Vision → text-AI fallback |
| Storage | Cloudinary (screenshots, setup images) |
| Email | Resend (domain edgecipline.com) with SMTP fallback |
| Push | Firebase Cloud Messaging; iOS APNs token handed to Firebase Messaging |
| Payments | Razorpay, Google Play Developer API, Apple App Store Server Library |
| Auth | JWT HS256 access tokens (15 min), opaque rotating refresh tokens (hashed, httpOnly cookie, family replay detection), tokenVersion revocation, Firebase ID tokens for Google and Apple |
| Monitoring | Sentry (frontend, backend, mobile), with throttled alerts (one per 15 min) when the Gemini circuit opens, the daily budget is exceeded, or coach failures spike (20 in 5 min). AI cost per day, feature, and top user at GET /api/admin/ai-usage |
| API docs | Swagger at /api/docs |

### 13.2 Request Pipeline

Request context → Sentry → HTTPS redirect → CORS allowlist (including capacitor://localhost) → helmet (strict CSP and HSTS in production) → timeout → logging → no-store cache headers → standard response envelope → input sanitising → global rate limiter → route (protect → Redis user cache → tokenVersion check → terms gate).

Webhooks are mounted before JSON parsing so their raw bodies can be verified.

### 13.3 Caching

- Redis response caching with TTL jitter and stampede protection.
- Per-user trade version (trade_version:<userId>) changes on every trade or setup change and invalidates analytics.
- Analytics snapshot service combines dashboard data in one call.
- Auth user cache in Redis.
- Client: React Query plus localStorage persistence; trade data refetches on reconnect.

### 13.4 Queues And Workers

| Queue | Worker | Settings |
|---|---|---|
| ocrQueue | ocrWorker | 3 attempts, 5s backoff |
| tradingDnaQueue | tradingDnaWorker | 2 attempts |
| smartNotificationsQueue | smartNotificationWorker (own PM2 app in production) | runSmartChecks and deliverNotification jobs, concurrency 8. Delivery jobs older than 6 h and smart checks older than 3 h are dropped |

### 13.5 Scheduled Jobs (Redis-locked; times IST unless noted)

Local-time jobs (utils/localTimeSchedule.js, services/localTimeJobRunner.js) tick every 15 minutes, fire within a 30-minute window of the user's local target time, take a lock per (timezone, local date) for 45 minutes, and dedupe per user per day. Their times are set by *_LOCAL_TIME variables; the legacy *_CRON variables are ignored for them.

| Job | Schedule | Purpose |
|---|---|---|
| OCR stalled-job reaper | Every 2 min | Fail OCR jobs with no consumer after 8 minutes |
| OCR screenshot retention | Hourly at :20 | Delete screenshots before the 24h job record expires |
| Session reminders | Every 15 min | London 12:45 (Europe/London), New York 18:15 (America/New_York), India 09:00 (Asia/Kolkata); each in its market's own timezone so DST is handled. Weekdays only, NSE holidays skipped, user weekend and night skipped, 45-minute lock per occurrence |
| Morning mentor | 07:00 user local (MORNING_MENTOR_LOCAL_TIME) | Daily focus message |
| Mind Score | 08:00 user local (MIND_PROGRESS_LOCAL_TIME) | Finalise the day's score, send at most one positive push. No Gemini call for dormant users |
| Mission progress | 21:30 evaluate and expire; 07:30 reminders (IST day bounds, ENABLE_MISSION_CRON, 20h lock per IST day) | Missions, including per-market trading-limit checks |
| Reflection reminder | 19:30 user local (REFLECTION_REMINDER_LOCAL_TIME) | Evening check-in |
| Streak protector | 21:00 user local (STREAK_PROTECTOR_LOCAL_TIME) | Streak at risk |
| Weekly report reminder | 09:00 | Reminder only, no AI call |
| Subscription expiry | Hourly | Expire lapsed Razorpay plans |
| Subscription rescue | Hourly at :15 | Rescue touchpoints |
| Free-tier nudge | Hourly at :35 | Free-tier touchpoints |
| Webhook reconciliation | Every 15 min | Replay failed webhook events |
| Checkout reconciliation | Every 15 min (CHECKOUT_RECONCILE_CRON) | Grant captured Razorpay payments whose checkout never finished |
| Webhook retention | 03:30 | Prune payloads after 90 days, token secrets after 30 |
| Play acknowledgement sweep | Every 30 min | Acknowledge Play purchases (Google refunds after 3 days otherwise) |
| Support auto-close | 02:00 | Close resolved tickets after 7 days |
| Data cleanup | 03:00 | Retention cleanup |

### 13.6 Deployment

- Backend on AWS EC2 under PM2 with four apps (backend/ecosystem.config.js): edgecipline-api (port 5000, restart at 1 GB), edgecipline-ocr-worker, edgecipline-smart-notification-worker (restart at 512 MB), edgecipline-trading-dna-worker.
- Staging (backend/ecosystem.staging.config.js) runs three apps: edgecipline-staging, edgecipline-staging-worker, edgecipline-staging-trading-dna-worker. It has no smart-notification worker and turns every notification cron off.
- The production box has 908 MB RAM and no swap; the kernel can kill the OCR worker mid-job (see section 22).
- Mongo backups: backend/scripts/backup-mongo.sh.
- Frontend web: static export. Mobile: Capacitor builds from the same code via scripts/build-mobile.mjs (pins the payment flags, prunes admin).
- Android release builds pin NEXT_PUBLIC_API_URL to production (the local .env.local points at localhost).
- iOS builds: the owner has no Mac; use GitHub Actions macOS runners for rebuilds.
- Branches: production currently runs the staging branch. CI deploys on push to main. Merging staging into main must be done carefully so iOS work is not dropped.
- CI (.github/workflows/deploy.yml): npm ci, security scan, mojibake check, mobile auth storage check, Android-only plugin check, payment isolation check, tests; then SSH deploy to EC2 and a health check.

### 13.7 Configuration (Main Environment Variables)

| Area | Variables |
|---|---|
| Core | NODE_ENV, PORT, MONGO_URI, REDIS_URL, JWT_SECRET, ADMIN_JWT_SECRET, TRUST_PROXY (required in production) |
| AI and OCR | GEMINI_API_KEY, GEMINI_MODEL, GEMINI_TRADE_MODEL, OPENAI_API_KEY, GOOGLE_VISION_*, OCR_JOB_INITIAL_DELAY_MS (default 0) |
| AI cost controls | GEMINI_DAILY_TOKEN_BUDGET (0 = off), COACH_FREE_WEEKLY_LIMIT (5), COACH_PREMIUM_DAILY_LIMIT (40), UPLOAD_PREMIUM_DAILY_LIMIT (50), GEMINI_CIRCUIT_FAILURE_THRESHOLD (5), GEMINI_CIRCUIT_WINDOW_MS (60000), GEMINI_CIRCUIT_OPEN_MS (60000), GEMINI_HEDGE_AFTER_MS (8000), GEMINI_EXTRACTION_TIMEOUT_MS (25000) |
| Mind Score | MIND_PROGRESS_ENABLED, MIND_PROGRESS_HOOKS, ENABLE_MIND_PROGRESS_CRON, MIND_PROGRESS_LOCAL_TIME (08:00), MIND_PROGRESS_CRON_CONCURRENCY (10), MIND_PROGRESS_AI_ENABLED |
| Notifications | MORNING_MENTOR_LOCAL_TIME, REFLECTION_REMINDER_LOCAL_TIME, STREAK_PROTECTOR_LOCAL_TIME, ENABLE_MISSION_CRON, DAILY_PUSH_CAP (6) |
| Requests | RATE_LIMIT_USER_MAX_REQUESTS (600 per 15 min for signed-in users), IDEMPOTENCY_STALE_CLAIM_MS (120000) |
| Storage, email, push | CLOUD_*, RESEND_*, SMTP_*, EMAIL_* (including EMAIL_LOGO_URL, an https PNG or JPG; empty uses the frontend /public logo), FIREBASE_* |
| Payments | RAZORPAY_KEY_ID / KEY_SECRET / WEBHOOK_SECRET, GOOGLE_PLAY_* (enabled flag, package, service account, RTDN audience, account salt), APPLE_IAP_* (enabled, bundle id, issuer, key, sandbox flags, account salt) |
| Free tier | FREE_TRADE_LIMIT (2), FREE_TRADE_LIMIT_ENFORCED (default false), FREE_AI_READS_PER_MONTH (10), FREE_UPLOAD_CAP_MODE (observe or enforce), FREE_UPLOAD_DAILY_LIMIT (10), FREE_UNSAVED_EXTRACTION_LIMIT (5), TRIAL_ENABLED, TRIAL_DAYS, FREE_TIER_NUDGE_* |
| New in v4 (all optional, safe defaults) | UPLOAD_REQUEST_TIMEOUT_MS (100000), CLOUDINARY_UPLOAD_TIMEOUT_MS (45000), LEAK_SCAN_REQUEST_TIMEOUT_MS (150000), TRADE_VISION_ESCALATION (on), GEMINI_MODEL_TRADE_VISION_STRONG (gemini-3.8-flash), GEMINI_THINKING_BUDGET_TRADING_DNA (1024), CHECKOUT_RECONCILE_CRON (*/15 * * * *), ENTITLEMENT_LEDGER_MODE (shadow) |
| Frontend builds | NEXT_PUBLIC_API_URL, NEXT_PUBLIC_PAYMENTS_ENABLED, NEXT_PUBLIC_PLAY_BILLING_ENABLED, NEXT_PUBLIC_APP_STORE_BILLING_ENABLED, NEXT_PUBLIC_FIREBASE_*, NEXT_PUBLIC_SENTRY_* |
| Monitoring | SENTRY_* |

Production refuses to boot with Razorpay test keys, and treats a broken Play service account as fatal. A missing required variable crash-loops PM2, so the server .env must be kept in step with .env.example (repo root). Many newer variables (Mind Score, *_LOCAL_TIME, EMAIL_LOGO_URL, RATE_LIMIT_USER_MAX_REQUESTS, IDEMPOTENCY_STALE_CLAIM_MS) are defined only in backend/config/index.js with safe defaults.

## 14. API Surface

All user routes require login unless marked public. Responses use a standard envelope.

| Prefix | Purpose |
|---|---|
| /api/auth | Register, login, Google, Apple, OTP reset, refresh, logout, logout-all, accept terms, me, preferences, onboarding state, delete account |
| /api/trades | Forex trades: quota, create, batch create (idempotent), list (keyset; ?export=1 returns every exported field with its own cache key), get, status, update, soft delete, restore |
| /api/indian/trades | Same for Indian trades (create, batch, and update validated by validation/indianTradeSchemas.js) |
| /api/upload | Screenshot upload, trade evidence, job status, cancel, queue health |
| /api/setups | Strategies, reference images, GET /rule-stats (Pro and up) |
| /api/checklists | Checklist tracking and reminder settings |
| /api/dashboard | Dashboard snapshot |
| /api/analytics, /api/indian/analytics | P&L without mistakes (pnl-breakdown), snapshot, summary, weekly, risk-reward, distribution, performance, time, quality, drawdown, insights, advanced, psychology, self-awareness, psychology cost, DNA, patterns, coach feed, timeline, discipline (Indian adds P&L breakdown) |
| /api/indian/intelligence | Indian intelligence summary |
| /api/reports | Weekly (list, get, generate now), monthly review (GET, POST), execution report, report card, coach letter |
| /api/leak-scan | Get the latest scan; POST screenshots (up to 10, slow-request timeout) |
| /api/premarket-plan | Today's plan for a market (Pro and up) |
| /api/mentor-share | Owner: list, create, revoke links; public GET /view?token= (rate limited) |
| /api/trading-dna | Get, list, generate (sync and async), job status, share token; public share view |
| /api/coach | Quota, quick prompts, refresh context, conversations, messages (streaming) |
| /api/missions | Templates, active, stats, history, profile, recommend, accept, archive, POST /custom (Elite), programme (GET, POST start, POST leave) |
| /api/streaks | Get, no-trade-today, recompute, set threshold |
| /api/mind-progress | GET / (full report), GET /card, GET /micro (reward after a save), POST /wins/seen, GET /targets/suggestions, PUT /target, DELETE /target |
| /api/reflections | Today, summary, list, submit, skip |
| /api/onboarding | Step endpoints and complete |
| /api/notifications | Inbox, read, read-all, opened, delivered, action |
| /api/profile | Device tokens (also saves the device's IANA timezone), notification preferences, risk-limits (GET and PATCH {market, dailyLossLimit, maxTradesPerDay, promptAnswered}) |
| /api/payments | Razorpay order and verify |
| /api/payments/google-play, /api/payments/app-store | Config, subscription, verify, restore |
| /api/promotions | Referral link resolve (public), attribution touch, coupon validate |
| /api/trial, /api/rescue | Status (tier, entitlements.levels, requiredTiers, limits used), paywall context, free-tier events, rescue banner and events |
| /api/support | Public config, home, articles; assistant and tickets need login |
| /api/feedback, /api/issues | Feedback and issue reports |
| Health | GET / and /health (database, Redis, rate limiter; 503 when degraded) |
| Webhooks | /api/payments/webhook (Razorpay, HMAC), /api/webhooks/google-play (Pub/Sub, OIDC), /api/webhooks/app-store (JWS) |
| Admin | /api/admin/* (auth, analytics, users, payments, trades, notifications, feedback, issues, missions, promotions, support, ai-usage?days=1-90) |

Rate limits are Redis-backed (in-memory fallback), per user or IP: global (600 per 15 min for signed-in users, 100 for anonymous traffic), auth (login/register about 5/min), refresh (about 10/min), password reset (per IP and per email), profile, device token, upload, status, payment, webhook, admin financial, admin destructive, issue report, coach chat (20/min), support, coupon validate, promotion touch, Trading DNA generate (about 2/min), DNA share (10/min), public share view (30/min).

Idempotency: Idempotency-Key or X-Idempotency-Key header on trade create and batch create; success is replayed, an in-flight duplicate gets 409, failures release the key. A timeout 408 keeps the claim, and a late 2xx is stored and replayed to the retry. In-progress claims older than 2 minutes are taken over.

Timeouts: the timeout middleware sends 408 REQUEST_TIMEOUT and closes the socket only after the response is flushed. Trade creation replies right after the commit (utils/postCommit): cache invalidation is capped at 1.5s and the free-tier recount at 2s (quota: null on timeout); notifications, streaks, onboarding, and Mind Score run after the response.

## 15. Data Model

| Collection | Holds |
|---|---|
| User | Identity, auth provider, Google/Apple ids, role, support role, status, pending deletion, OTP and lockout, Razorpay subscription fields, Play and App Store entitlement expiries, trial and free-tier state, onboarding, preferred market, trading style, terms acceptance, token version, streaks (including timezone), attribution, riskLimits per market (dailyLossLimit, maxTradesPerDay, promptAnsweredAt), welcomeEmailSentAt |
| Trade | Forex trade: prices, SL/TP, P&L, fees, session, dates, OCR fields (raw text, AI response, confidence, job id), psychology fields, setup rules snapshot and score, quality, AI loss debrief, soft-delete fields |
| IndianTrade | Indian trade: segment, instrument, underlying, option type, strike, expiry, lot size, quantity, exchange, sector, brokerage, taxes, ocrJobId, plus the same psychology and soft-delete fields |
| OCRJob | Upload job: market, broker, image, hash, status, attempts, extracted data, confirmed trade, recovery attempts, 24h expiry |
| ExtractionLog | Audit of each extraction |
| SetupStrategy | Setups, rules, reference images |
| ChecklistTracking, ChecklistNotificationSetting | Checklist results and reminder settings |
| DailyDisciplineEntry | Per-day trade count, no-trade-today, rule hit (feeds streaks) |
| DailyReflection | Evening reflection and AI line |
| WeeklyReport | Snapshot, AI feedback, model, prompt version |
| TradingDnaReport | Period, window, data bundle, AI output, model, versions, share token |
| CoachConversation, CoachMessage | Chats; messages carry status, billable, superseded, model, tokens, latency |
| MissionTemplate, MissionAssignment | Mission definitions (including Elite users' own templates) and per-user progress |
| MindProfile, MindScoreDaily, MindMilestone, MindTarget, MindInsight | Mind Score profile and level, daily scores, wins, weekly targets, AI insights |
| AiUsage | One row per Gemini call (feature, model, tokens, ok, error, latency); expires after 180 days |
| Notification, NotificationHistory, NotificationPreference, NotificationDebugLog, DeviceToken | Inbox, delivery history and dedupe, preferences and quiet hours, debug, push tokens |
| Payment, CheckoutSession | Razorpay payments and checkout quotes |
| PlaySubscription, AppStoreSubscription | Store subscription state, bound to the account |
| WebhookEvent | Webhook dedupe, retry, and retention |
| Coupon, CouponRedemption, CouponUserUsage, Campaign, Influencer, AttributionTouch | Promotions and attribution |
| RescueDispatch | Rescue and free-tier funnel log |
| AnalyticsEvent | Product analytics events |
| SupportTicket, SupportMessage, SupportAuditLog, KnowledgeBaseArticle, ArticleFeedback | Support system |
| Feedback, IssueReport | Feedback and bug reports |
| RefreshToken, IdempotencyRecord | Sessions and request dedupe |
| MonthlyReview, CoachLetter | Elite monthly review and coach letter, one per user, market and month |
| LeakScan | Leak Scan results and the 30-day window |
| PremarketPlan | One plan per user, market and local day |
| MentorShare | Share links (hashed token, expiry, revoked) |
| DisciplineProgramme | Programme weeks, progress, status, pause |
| EntitlementAdjustment | Ledger entries behind the Razorpay tier (shadow mode) |
| UsageCounter, GlobalCounter, FreeTradeSlot | Atomic counters for AI reads, coach and debrief caps, Founding Member seats, and free trade slots |
| UserAsset | Uploaded images owned by a user (stops cross-user deletes) |

## 16. Security, Privacy, And Compliance

- Roles: User and Admin, plus support roles for agents. Future: Coach/Mentor.
- Every query is scoped to the logged-in user; ownership tests cover trades, uploads, notifications, checklists, reports, feedback. Trade fields are allowlisted against mass assignment.
- Passwords hashed with bcrypt; lockout after 5 failures for 15 minutes; reset revokes all sessions.
- Refresh token reuse revokes the whole token family.
- Webhooks verified: Razorpay HMAC, Google Pub/Sub OIDC, Apple JWS signed chain.
- Store purchases bound to the account with HMAC tokens (obfuscatedAccountId on Play, appAccountToken on Apple).
- TRUST_PROXY must be set in production; trust-all values are rejected.
- Logs redact secrets; strict CORS (no wildcard previews); strict CSP and HSTS.
- Mobile tokens live in Keystore/Keychain only; CI blocks any fallback to plain storage.
- Account deletion purges about 30 user collections (now including AiUsage and the five Mind Score collections) and keeps legally required payment records.
- Store compliance: Play Data Safety form done, financial features declared "none", 18+ rating, public deletion page. Apple Guideline 5.1.1(v) handled by in-app deletion with Sign in with Apple revocation.
- Disclaimers: analytics and coaching are educational, not financial advice.

## 17. Reliability And Capacity

### 17.1 Capacity (Load Test 2026-08-21, Single Laptop Process)

- Safe: 150 virtual users, about 108 requests/second, about 1,350 concurrent real users.
- Sustainable: 200 virtual users, about 1,800 concurrent real users.
- Breaks around 300 virtual users; ceiling 160-170 requests/second; zero server errors across about 350,000 requests.
- Bottlenecks: single API process, bcrypt blocking about 68ms per login, global rate limit too tight for heavy users.

### 17.2 Failure-Mode Audit Status (2026-10-14 Audit)

| Issue | Status |
|---|---|
| Endless OCR spinner when no worker runs | Fixed: server reaper + 10-minute client deadline |
| Raw AI provider errors shown to users | Fixed: friendly error mapping (OCR and coach) |
| Client timeout shorter than server deadline | Fixed: 20s client timeout |
| Duplicate trades on retry | Fixed: idempotency keys |
| Coach charges a question when the AI fails | Fixed: refund and retry |
| Trade save shows "Request timed out" although the trade saved | Fixed (2026-11-23): reply right after commit, side effects after the response, idempotent re-send |
| Multi-trade screenshot locks after the first save | Fixed (2026-11-17): usage counted from live trades stamped with ocrJobId |
| Gemini hangs or outages stall every AI feature | Fixed (2026-11-20): hedged calls, 25s cap, shared circuit breaker with fallbacks |
| Cancel mid-upload hangs on "Cancelling..." | Fixed (2026-11-22) |
| Notifications at wrong times on weekends, across DST, or to wrong recipients | Fixed (2026-11-26): local-time scheduling and per-market timezones |
| OCR worker killed by the kernel on the 908 MB production box (upload stuck at 75%) | Open: add swap or a bigger instance |
| /health fails when only Redis is down | Open (review) |
| Lost Play notifications never recovered | Partly covered by the acknowledgement sweep and app reconcile; RTDN setup still open |
| Timeouts shown as "you're offline" | Open (review) |

## 18. Success Metrics

### 18.1 Activation

- Signup → first saved trade (target 60%+).
- New users who try screenshot upload (target 40%+).
- Valid uploads that complete (target 80%+).
- Extracted trades saved after review; time from signup to first trade; onboarding completion.

### 18.2 Engagement

- Trades per active user per week; weekly active users.
- Users viewing analytics weekly (target 50%+).
- Checklist completion, psychology field completion, reflection completion.
- Coach questions per user per week; share of free users hitting the coach quota.
- Active streak holders and average streak length; missions accepted and completed.

### 18.3 Retention

- D1, D7, D30; weekly returning users.
- Cohorts by first successful upload, first insight viewed, first streak of 7, first mission completed.

### 18.4 Monetisation

- Free-to-paid conversion by plan (Starter, Pro, Elite) and by platform (Razorpay, Play, Apple); upgrades Starter → Pro → Elite; Pro taste → Pro conversion; Leak Scan → paid conversion.
- Conversion after hitting the trade limit vs not.
- Checkout start rate, payment success rate, MRR, churn, rescue funnel win-back rate, coupon and referral attribution.

### 18.5 Quality

- Extraction accuracy by broker and market (goal: 85% field accuracy across the top 10 brokers).
- Manual correction rate; failed upload rate; non-trade rejection accuracy; median extraction time.
- Coach failure and refund rate; support tickets per 100 uploads.

## 19. Deliberately Not Building In v1

- Live trading, order execution, broker account linking or auto-sync.
- Buy/sell signals, predictions, copy trading.
- Social feed, public profiles, community chat.
- Multi-asset portfolio management, tax filing.
- Options payoff modelling, real-time market data, backtesting.
- Strategy marketplace, funded-account challenge management.
- Institutional risk features, complex team permissions, white-label partnerships.
- Any promise of profit or financial advice.

## 20. Key Assumptions

- Traders want to journal but avoid manual entry.
- Screenshot upload is a strong enough wedge for activation.
- Traders will correct extracted fields when most are right.
- Psychology and discipline insights differentiate more than P&L charts.
- Indian traders are underserved by generic journals.
- Free logging plus a free Leak Scan that shows leaks in money, and plan-labelled locked insights, drive conversion to Starter, Pro and Elite.
- Many retail traders operate from phones, on both Android and iPhone.
- A coach that answers with the user's own data is worth paying for.

## 21. Risks And Mitigations

| Risk | Mitigation |
|---|---|
| Extraction accuracy is inconsistent | Confidence score, needs-review state, easy correction, broker-specific tracking, manual fallback |
| Users skip psychology fields | Chips and defaults, optional fields, show what they unlock, never block saving |
| Analytics feel generic | Locked states until data exists, insights tied to user data, always end with an action |
| Users expect signals | Clear positioning and voice rules; coach prompt forbids signals |
| AI provider outages or model retirement | Multi-step OCR fallback, deterministic fallbacks for reflections and onboarding, model set by env, coach refunds |
| Three billing systems drift apart | One tier resolver, separate expiries and tier windows, webhook reconciliation, Play sweep, CI payment-isolation check |
| Store review rejection | Handoff docs, demo account, in-app deletion, Apple revocation, 18+ rating |
| Weak paid conversion | Immediate free value, gate trade volume not basic journaling, rescue and nudge funnels |
| Forex and Indian complexity slows the team | Separate models and routes, shared UI where possible |
| Single API process limits scale | PM2 cluster or more instances, async password hashing, tune global rate limit |

## 22. Known Gaps And Tech Debt

| Gap | Impact | Suggested fix |
|---|---|---|
| The four-plan release is not on production yet | Users still see the old Pro-only plans | Merge feat/three-tier-subscriptions into staging, deploy to EC2, then build and submit Android and iOS with the Starter / Pro / Elite store products |
| Free trade limit switch differs between code and local env | Code default is off (logging free), the founder's local .env has FREE_TRADE_LIMIT_ENFORCED=true, and the "Log a trade" guide still says "Free: 2 trades per market" | Decide (section 24), set it on EC2, and align the guide text |
| Production box has 908 MB RAM and no swap | Kernel kills the OCR worker mid-job; uploads stall | Add swap or move to a larger instance |
| Local dev machine has about 6 GB RAM | Next dev server and MongoDB crash under load ("Insufficient system resources") | Close other apps during dev; run one heavy step at a time |
| Shipped apps (iOS 1.0, Android 1.1.2) must keep working | Tightening responses can break them | Keep old response shapes (for example 429 UPLOAD_DAILY_LIMIT, 402 COACH_DAILY_LIMIT) |
| Entitlement ledger still in shadow mode | Ledger is computed but not authoritative | Compare for a few weeks, then switch ENTITLEMENT_LEDGER_MODE |
| Lint warnings in older files (hex colours, legacy tokens) | Design drift in old screens | Fix file by file; baselines must never grow |
| A local test build folder (frontend/out) holds a dummy payment key | Must never be deployed | Delete it; always build with real env on the server |
| Server push payload has no explicit APNs block | iOS push behaviour should be verified on device | Add an apns section to the FCM payload |
| .env.example drift; many variables only in backend/config/index.js | New environments rely on code defaults | Add the v4 variables (13.7) to .env.example |
| Production runs staging; CI deploys main | A careless merge drops iOS work | Merge staging into main deliberately, then deploy from main |
| Timezone is only learned from push registration | Web-only users stay on Asia/Kolkata | Let users pick a timezone in Settings |
| Google Play RTDN and Sentry upload token not finished | Missed renewals rely on sweeps; less readable crash reports | Finish setup |

## 23. Roadmap

### 23.1 Shipped

- Phase 1, journal core: auth, manual entry, screenshot upload, journal CRUD, dashboard, Forex/Indian separation.
- Phase 2, discipline layer: setups, checklists, psychology fields, mistake tags, discipline analytics.
- Phase 3, coaching and review: Trading DNA, patterns, coach feed, weekly reports, self-awareness, psychology cost.
- Phase 4, monetisation and operations: plans, Razorpay, admin console, support center, notification preferences, promotions.
- Phase 5, mobile: Android app, push, native checklist, bottom navigation, Play Billing.
- Phase 6, behavioural gamification: streaks, missions, reflections, morning mentor.
- Phase 7, coach and iOS: coach chat, iOS app with Apple IAP and Sign in with Apple, reliability hardening.
- Phase 8, mind and polish (November 2026): Mind Score, dark theme and app redesign, Today's plan, trading limits, CSV export, Gemini cost controls, local-time notifications, welcome email, iOS 1.0 live.
- Phase 9, plans and paid features (December 2026): Free / Starter / Pro / Elite on all three stores, Leak Scan, Report Card, P&L without mistakes, Tilt Guard, Loss Debrief, Pre-market Plan, rule-by-rule results, Monthly review, Coach Letter, PDF export, Discipline Programme, Mentor Share, own missions, DNA compare, Quick log and the shared form, four-place navigation, Insights hub, feature guides and Help articles, NSE ticker resolver.

### 23.2 Next

- Deploy Phase 9 to EC2; build and submit Android and iOS with the tier products; iOS 1.1 checklist Live Activity.
- Switch the entitlement ledger from shadow to live after a clean comparison period.
- Close the known gaps in section 22.
- Coach: cross-chat memory, weekly coach digest push, voice input, suggested tags.
- Onboarding analytics, A/B tests on the plan cards, day 1/3/7 drip pushes.
- Timezone picker in Settings; batch upload; more broker templates.

### 23.3 Proposed (Not Built)

- Discipline ranking: monthly seasons, 5 divisions (Elite, Sharp, Disciplined, Steady, Tilted), groups of about 30, top 5 promoted and bottom 5 relegated. Points per day: logged day 2, checklist 2, rules followed 3, reflection 2, mission 5, daily cap 10. At least 5 trades in the season to appear. Never ranks P&L, screen time, or volume. Opt-in with a display handle.
- Mentor and community dashboards, cohort benchmarks, trading plan builder, AI next-week checklist, annotated setup images.

## 24. Open Questions

- Production setting for FREE_TRADE_LIMIT_ENFORCED: keep logging free for everyone (code default), or keep the 2-trades-per-market limit?
- Do the store prices for Starter / Pro / Elite in Play Console and App Store Connect match INR 349 / 699 / 999?
- When should the entitlement ledger leave shadow mode?
- Which market do we lead with publicly: Indian options, Forex, or both equally?
- Which brokers are launch-critical for extraction quality?
- Discipline ranking: do mission points count, minimum group size, keep the "Tilted" name, monthly or 2-week seasons?
- Should Trading DNA share links expire?
- Should we add badges or a leaderboard before the ranking system?
- What compliance disclaimer is shown on analytics and coach answers in each country?
- Should parts of the Mind Score (targets, AI insight) become paid, or stay free as an engagement hook?
- Should Mentor Share links allow longer than 90 days for coaches with many students?

## 25. Glossary

| Term | Meaning |
|---|---|
| Setup | A saved trading strategy with a list of rules |
| Setup score | Share of a setup's rules followed on a trade (0-100) |
| Entry basis | Why the trade was taken: plan, emotion, or impulsive |
| Trade quality | System score from setup, entry, emotion, retake, confidence (Great / Average / Poor) |
| Self-awareness | How closely the user's own rating matches the system rating |
| Psychology cost | Money lost on trades tagged with emotions, mistakes, or broken rules |
| Trading DNA | The user's trading identity: where their edge and leaks are |
| Intelligence Hub | The five-question page that organises all insights |
| Coach feed | Ranked, rule-based coaching insights |
| Coach chat | Conversational AI coach grounded in the user's data |
| Mission | A time-boxed behaviour goal tracked automatically |
| Mind Score | 0-100 psychology-only score with 6 levels, shown on /progress |
| Mind Win | A milestone moment in the Mind Score (level-up, calm under pressure, zero-revenge week, and so on) |
| Today's plan | The 3-step daily loop card on Home |
| Trading limits | User-set daily loss limit and max trades per day, per market; they drive alerts, never block |
| Fair-use cap | Daily and monthly ceiling on AI use per plan (section 8.5) |
| Circuit breaker | Shared switch that skips Gemini for 60s after repeated failures so features fall back fast |
| Streak | Consecutive days or trades meeting a habit rule |
| Reflection | 30-second evening check-in |
| Morning mentor | Daily 07:00 IST focus message |
| Rescue funnel | Reminders around subscription expiry |
| Free-tier nudge | Reminders after the last free trade is used |
| ISO week | Monday-to-Sunday week used for the coach quota |
| Starter / Pro / Elite | The three paid plans (INR 349 / 699 / 999 a month); the highest live entitlement from Razorpay, Play, Apple or an admin grant wins |
| Tier | A user's plan level: free, starter, pro or elite |
| LockedFeature | The one lock style: blurred own numbers plus "Unlock with {Plan}" |
| Leak Scan | Free AI scan of last month's P&L screenshots that prices emotional leaks |
| Tilt Guard | Pro warning after 2 losses in a row |
| Loss Debrief | Pro two-line AI note on every losing trade |
| Founding Member | One of the first 200 paying buyers; price locked 6 months |
| Feature guide | The ⓘ "How it works" panel on a feature |
| RTDN | Google Play real-time developer notifications |
| Idempotency key | A request id that stops a retried request from creating a duplicate |
