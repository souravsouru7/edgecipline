# Edgecipline — Complete UI/UX Audit

**Date:** 1 Dec 2026 · **Branch:** `feat/three-tier-subscriptions` · **Scope:** the whole web/mobile app in `frontend/` — 77 user pages, 16 admin pages (admin only lightly checked).

**How to read this:** every finding has a severity, what the trader actually feels, where it is in the code (click the link), and the fix.

- **High** = a trader loses data, gets stuck, can't find something they paid for, or sees something broken.
- **Med** = confusing, inconsistent or slow, but there's a way through.
- **Low** = polish.
- **Effort** for each fix: **S** = under a day, **M** = 1–3 days, **L** = a week or more.

---

## 1. Summary

The app's newer screens are good: Home, Journal, Checklist, login/register and the new Plans page all use the shared design system and handle loading, empty and error states properly. The problems sit in three places:

1. **Older screens never moved to the new design.** Add trade, Upload, both Analytics pages, Weekly reports, Coach and the paywalls still use old colours and hand-written styles. Some of them look wrong in dark mode, which is the default.
2. **Paid features are hard to find.** Missions has no link anywhere. Report Card, Execution report, Monthly review and Leak Scan are only reachable from small text links deep inside Analytics.
3. **Forex and Indian market are two separate copies of each screen.** They have drifted apart: different filters, different meaning of R:R, different layouts.

### Scorecard

| Area | Rating | One-line reason |
|---|---|---|
| Navigation & findability | 🔴 Poor | Missions, Reports pages, Leak Scan, Streaks are hidden |
| Visual consistency | 🔴 Poor | ~2,890 hard-coded colours, 1,217 old colour tokens, 3,313 inline styles |
| Forms (add / edit / upload) | 🟠 Needs work | Long, required fields unmarked, errors only on submit, data can be lost |
| Loading / empty / error states | 🟠 Needs work | New screens good; Analytics shows walls of "—", Indian Analytics shows zeros on error |
| Accessibility | 🟠 Needs work | Focus outline removed 42×, grey text fails contrast, tiny text |
| Mobile | 🟠 Needs work | Tilt Guard + upgrade card hidden behind the tab bar; banner stacking |
| Paywalls & upsell | 🟠 Needs work | 3 different paywalls, "Premium" wording, too many upsells at once |
| AI output | 🟠 Needs work | Made-up "evidence" text, wrong wait times, no stop/copy in Coach |
| Copy & naming | 🟠 Needs work | Same feature has 3–4 names |
| Auth & onboarding | 🟢 Good | Proper forms, autofill, password rules; errors should be inline |
| Plans page & locks | 🟢 Good | Redesigned 1 Dec; one lock style, but older locks still exist |

---

## 2. Top 15 fixes (do these first)

| # | Sev | Problem | Where | Fix | Effort |
|---|---|---|---|---|---|
| 1 | High | Analytics insight cards show **"??"** as the icon, and one title reads "High confidence **?** losing trades". The emojis were lost to an encoding problem. | [analytics/page.js:185-253](../frontend/app/analytics/page.js#L185) | Replace with lucide icons | S |
| 2 | High | On phones, the **Tilt Guard warning, its break timer and the post-save upgrade card are hidden behind the bottom tab bar**. They share z-index 900 with the tab bar and sit at bottom 16px, so their buttons are covered. | [TiltGuardHost.jsx:40-46](../frontend/features/premium/components/TiltGuardHost.jsx#L40), [:146-151](../frontend/features/premium/components/TiltGuardHost.jsx#L146), [UpgradePromptHost.jsx:56-62](../frontend/features/premium/components/UpgradePromptHost.jsx#L56) | `bottom: calc(68px + 16px + safe-area)` at ≤768px, the same fix `.ec-mind-micro` already uses | S |
| 3 | High | **Switching market on Add trade / Upload throws away everything typed.** The market switcher is shown on those forms, and switching does a full page change. No form warns about unsaved changes. | [add-trade/page.js:102](../frontend/app/add-trade/page.js#L102), [upload-trade/page.js:1248](../frontend/app/upload-trade/page.js#L1248), [marketNavigation.js:70](../frontend/utils/marketNavigation.js#L70) | Hide the switcher on forms (Edit already does); add a "you have unsaved changes" guard | S |
| 4 | High | **Missions has no link anywhere in the app.** It only opens from a push notification. That also hides the Elite Discipline Programme and custom missions. | [navigation.js:32-53](../frontend/features/shared/navigation.js#L32) | Add to the More sheet / sidebar, and link it from the Mind Score card | S |
| 5 | High | **Report Card, Execution report, Monthly review and the free Leak Scan are only linked from small purple text inside Analytics → Psychology cost**, and only once there's enough data. New users never see the free Leak Scan. | [analytics/page.js:1092-1103](../frontend/app/analytics/page.js#L1092), [indian-market/analytics/page.js:1263-1277](../frontend/app/indian-market/analytics/page.js#L1263) | Make "Reports" a hub page with cards for all reports; link Leak Scan from the new-user Home | M |
| 6 | High | **No logout and no theme toggle in the sidebar at 1024–1279px** (laptop widths). The buttons carry a class that hides labels in the compact sidebar, and the header logout is also hidden at that width. | [AppSidebar.jsx:104-115](../frontend/features/shared/components/AppSidebar.jsx#L104) | Keep icon buttons visible in the compact sidebar | S |
| 7 | High | **The Upload page resets margin and padding on the whole app** (`* { margin:0; padding:0 }` with no scope). Spacing on other screens breaks after visiting Upload. | [upload-trade/page.js:1526-1531](../frontend/app/upload-trade/page.js#L1526) | Scope the rule to `.ec-log` | S |
| 8 | High | **The AI coach feed invents text.** When the AI gives no evidence, the card shows generic lines such as "Based on the trade sample and category shown in this card." | [AICoachFeedWidget.jsx:119-130](../frontend/features/ai-coach/components/AICoachFeedWidget.jsx#L119) | Hide empty fields; never show stand-in evidence | S |
| 9 | High | **Bright white screens in dark mode** (dark is the default): the Indian Intelligence module, `/issues/detail`, `/upload`, the three paywalls, the journal "Load more" button and the delete-account dialog. | [IndianIntelligenceModule.tsx:321](../frontend/features/indian-intelligence/components/IndianIntelligenceModule.tsx#L321), [LoadMoreSentinel.jsx:38](../frontend/features/shared/components/LoadMoreSentinel.jsx#L38), [SmartPaywall.js:421](../frontend/components/SmartPaywall.js#L421) | Move to `--ec-*` colours | M |
| 10 | High | **Add trade validates only on Save**, one toast at a time, without jumping to the bad field. Lot size is required but not starred, and the 3 required psychology fields are at the very bottom. | [useAddTrade.js:285-381](../frontend/features/trade/hooks/useAddTrade.js#L285) | Inline errors under fields, scroll to the first error, mark required fields, group into Trade → Risk → Review | M |
| 11 | High | **Upload review doesn't show what the AI was unsure of.** Only a missing date is flagged; everything else hides behind one "I checked" checkbox. | [upload-trade/page.js:805](../frontend/app/upload-trade/page.js#L805), [:601](../frontend/app/upload-trade/page.js#L601) | Mark AI-filled fields, highlight low-confidence ones, "3 fields need checking" summary | M |
| 12 | High | **Analytics with 0 trades** shows 11 empty KPI cards and 8 "No data yet" cards; the "No trades yet" message is at the bottom. | [analytics/page.js:691-726](../frontend/app/analytics/page.js#L691), [:1388](../frontend/app/analytics/page.js#L1388) | One early empty state with a "Log your first trade" button | S |
| 13 | High | **Upgrade buttons go to different places.** Header, trial banner and rescue banner open a modal; locks and prompts go to `/pricing`; `/pricing` then opens a modal that **asks for the plan again**. | [PageHeader.jsx:126](../frontend/features/shared/components/PageHeader.jsx#L126), [SmartPaywall.js:477](../frontend/components/SmartPaywall.js#L477) | Every upgrade goes to `/pricing`; the modal only confirms and pays | M |
| 14 | High | **Too many upsells at once.** A Free user can see the trial banner (can't dismiss), rescue banner, header Upgrade, inline locks, post-save prompt, Mind Score nudge and coach-limit banner together. | [UpgradePromptHost.jsx:12](../frontend/features/premium/components/UpgradePromptHost.jsx#L12), [TrialCountdownBanner.js](../frontend/components/TrialCountdownBanner.js) | One "upsell budget": max one banner and one prompt per session | M |
| 15 | High | **Checklist below 80% gives only a disabled button.** The trader can't log a trade they took anyway, so only A+ trades get recorded and the data is biased. | [ChecklistParts.jsx:127-131](../frontend/features/checklist/components/ChecklistParts.jsx#L127) | "Log anyway" and a real "Skip" that records the event | S |

---

## 3. Navigation & findability

**How it works today:**
- One menu definition, in [navigation.js](../frontend/features/shared/navigation.js), drives the desktop sidebar, the phone tab bar and the tablet drawer.
- **Main menu:** Home, Journal, Checklist, Setups, Analytics, Insights, Coach, Reports (= Weekly reports), Notifications, Settings, Help.
- **Phone tab bar:** Home · Journal · + Log · Coach · More.

### Pages with no menu link

| Page | How you get there today | Sev | Fix |
|---|---|---|---|
| `/missions` | Push notification only | High | Menu + Mind Score card |
| `/report-card`, `/execution-report`, `/monthly-review`, `/leak-scan` | Small links inside Analytics → Psychology cost (needs data) | High | Reports hub |
| `/coach-letter` | Links inside Report Card / Weekly reports | Med | Reports hub |
| `/mentor` (Mentor Share) | Settings → "Your data" | Med | Reports hub |
| `/streaks` | Home streak chip — only shown when the streak is above 0 | Med | Progress group; show "Start a streak" at 0 |
| `/progress` (Mind Score) | Mind Score card on Home | Med | Progress group |
| `/reflection` (history) | Only from inside `/reflection` itself | Med | Link from the reflection sheet |
| `/trading-dna` | Analytics; the Insights "Trading DNA" card goes to the wrong place (Analytics section) | Med | Point the Insights card at `/trading-dna` |
| `/pricing` | Only from paywalls / locks; the sidebar opens a different modal | Low | One purchase surface |

### Proposed menu

- **Reports** (hub page with cards): Weekly report · Monthly review · Report Card · Coach Letter · Execution report · Trading DNA · Leak Scan (free) · Mentor Share.
- **Progress** (one page with tabs): Mind Score · Streaks · Reflections · Missions (+ Discipline Programme).
- **Insights** keeps AI coach feed and patterns, and links to both hubs.

### Leftovers to clean up

| Item | Why | Fix |
|---|---|---|
| `/upload` | Old Tailwind page, light-only, nothing links to it ([upload/page.js:30](../frontend/app/upload/page.js#L30)) | Delete or redirect to `/upload-trade` |
| `/issues/detail` | Old light page, still linked from Help articles ([issues/detail/page.js:81](../frontend/app/issues/detail/page.js#L81)) | Merge into `/support/tickets/detail` |
| `SmartPaywall.disabled.js`, `PlayBillingPaywall.disabled.js`, `AppStorePaywall.disabled.js`, `WelcomeGuide`, `PageBackNav`, `GettingStartedCard` | Unused | Delete |
| Hidden-route lists in 4 places (`CHROMELESS_PREFIXES`, `MobileBottomNav`, `SupportWidget`, `AuthSessionBootstrap`) | They disagree (e.g. `/support` hides tabs but shows the sidebar) | One shared map in `navigation.js` |
| Phone tab bar shows for signed-out visitors on `/pricing` and `/leak-scan` | Tabs lead to sign-in walls ([MobileBottomNav.jsx:49](../frontend/features/shared/components/MobileBottomNav.jsx#L49)) | Same sign-in check as the sidebar |

---

## 4. Visual consistency (design system)

The new design system lives in [design-system.css](../frontend/app/design-system.css): `--ec-*` colours, dark and light themes, and shared components in `features/shared/components/ui`. About half the app uses it.

| Measure | Count |
|---|---|
| Old colour tokens `var(--lg-*)` | 1,217 uses in 45 files |
| Old tokens `var(--color-*)` | 386 uses in 13 files |
| New tokens `var(--ec-*)` | 459 uses in 50 files |
| Hard-coded hex colours | ~2,890 in 105 files |
| Purple `#8B5CF6` (not in the palette, which has one green accent) | 40 |
| Inline `style={{…}}` | 3,313 in 184 files |
| Files with their own `<style>` block | 65 |
| Light-only fallbacks like `var(--lg-card, #FFF)` | 344 |
| "Plus Jakarta Sans" font (the design system uses Inter) | 99 in 52 files |
| Raw `<button>` vs shared `<Button>` | 363 vs 99 |
| User pages using the shared UI kit | 35 of 77 |

**Worst files:**

| File | Lines | Inline styles | Old tokens | Hex |
|---|---|---|---|---|
| [indian-market/analytics/page.js](../frontend/app/indian-market/analytics/page.js) | 1,781 | 374 | 76 | — |
| [upload-trade/page.js](../frontend/app/upload-trade/page.js) | 1,588 | 209 | 155 | 167 |
| [analytics/page.js](../frontend/app/analytics/page.js) | 1,430 | 169 | 57 | — |
| [weekly-reports/page.js](../frontend/app/weekly-reports/page.js) | — | 141 | 46 | 41 |
| [indian-market/add-trade/page.js](../frontend/app/indian-market/add-trade/page.js) | 1,079 | 119 | 47 | — |
| [AICoachFeedWidget.jsx](../frontend/features/ai-coach/components/AICoachFeedWidget.jsx) | — | — | — | 61 |
| [SmartPaywall.js](../frontend/components/SmartPaywall.js) | — | — | — | 50 |

### Duplicated components

| Component | Copies | Fix |
|---|---|---|
| StatCard | 5 (kit + analytics + dashboard (hard-coded `#fff`) + Indian analytics + admin) | Use `ui/StatCard` |
| Modal / dialog | ~20 hand-made `role="dialog"` overlays (FirstLoginWelcome, TradeLimitDialog, LastFreeTradeSheet, IssueReportModal, PremiumWelcome, MindCelebration, 3 paywalls, DailyThought, DeleteAccountSection…), each with its own z-index and focus handling | Use `ResponsiveModal` |
| Empty state | 4 local versions | Use `ui/EmptyState` |
| Spinner | 16 separate `@keyframes` | Use `ui/Spinner` |
| Lock for paid features | 5 styles (see section 9) | Use `LockedFeature` |

### Root cause in dark mode
- Old `--lg-*` colours are mapped to the new ones only **inside** `.ec-app` ([design-system.css:1616-1639](../frontend/app/design-system.css#L1616)). Anything mounted outside it (toasts, root-level modals, global hosts) falls back to light colours.
- The body background is beige `#f0eee9` ([globals.css:51](../frontend/app/globals.css#L51)) and only turns dark through `body:has(.ec-app)`.
- `PageHeader` defaults to `themed=false`, a beige bar; 5 call sites still use it.

**Fix:**
- Map the old tokens at `:root[data-theme]`.
- Point `--background` to `--ec-bg`.
- Make `themed` the default.
- Then migrate file by file, starting with Upload, Analytics, Weekly reports, Coach and the paywalls.

---

## 5. Screen by screen

### Home / Dashboard — [MarketDashboardPage.jsx](../frontend/features/dashboard/components/MarketDashboardPage.jsx)
Good: skeletons, error states, separate guided home for new users.

| Sev | Problem | Where | Fix |
|---|---|---|---|
| Med | ~10 card areas; "AI coach" card + full "AI coach feed" + "What to improve" all say similar things | [:359-387](../frontend/features/dashboard/components/MarketDashboardPage.jsx#L359) | One coach card with "See more" |
| Low | A market with 0 trades still shows the full grid of "—" | [:308](../frontend/features/dashboard/components/MarketDashboardPage.jsx#L308) | One "Log your first trade in this market" card |
| Low | Streak chip hidden at 0 | [:340](../frontend/features/dashboard/components/MarketDashboardPage.jsx#L340) | Show "Start a streak" |
| ✅ | Overlapping "Today" cards — **fixed 1 Dec** | design-system.css | — |

### Journal — [trades/page.js](../frontend/app/trades/page.js), [indian-market/trades/page.js](../frontend/app/indian-market/trades/page.js)
Good: shared shell, skeletons, 3 empty states, rate-limit countdown.

| Sev | Problem | Where | Fix |
|---|---|---|---|
| Med | Filters differ: Forex = Long/Short; Indian = Wins/Losses/Calls/Puts | [trades/page.js:19](../frontend/app/trades/page.js#L19), [indian…:26](../frontend/app/indian-market/trades/page.js#L26) | One set: All · Wins · Losses · Long · Short (+ CE/PE) |
| Low | "x of y trades" footer on Forex only | [trades/page.js:94](../frontend/app/trades/page.js#L94) | Add to Indian |
| Low | Rule score shows a bare "%" (meaning only in hover title); colour cut-offs differ across 3 places (70/50, 70/40, 80/50) | [TradeListRow.jsx:104](../frontend/features/journal/components/TradeListRow.jsx#L104) | Visible "Rules 75%" + one shared `scoreTone()` |
| Med | "Load more" button is white in dark mode | [LoadMoreSentinel.jsx:38](../frontend/features/shared/components/LoadMoreSentinel.jsx#L38) | Use `ui/Button` |

### Trade detail & edit

| Sev | Problem | Where | Fix |
|---|---|---|---|
| High | Forex and Indian detail differ: notes editable only on Indian, R:R = planned (Forex) vs actual (Indian), "Strategy" vs "Setup", screenshots left vs right | [trades/view/page.js:56,86,106,138](../frontend/app/trades/view/page.js#L56), [indian…/view:62,101,200,234](../frontend/app/indian-market/trades/view/page.js#L62) | One detail template with market slots |
| Med | A network error shows "Trade not found" with no retry; no Delete on the detail page | [TradeDetailParts.jsx:39-41](../frontend/features/trade/components/TradeDetailParts.jsx#L39) | `ErrorState` with retry; Delete in top bar |
| High | Indian edit is half-finished: screenshot is a raw URL text box, setup and mistake tag are free text (Add uses dropdowns), ALL-CAPS labels, home-made rules checklist | [indian…/edit/page.js:466,483,705,717](../frontend/app/indian-market/trades/edit/page.js#L466) | Reuse Add's components |
| Med | Edit and Add disagree: P&L calculated on Add but typed on Edit; Edit lacks commission/swap; mood 4 = "Good" vs "Confident"; 10 vs 8 emotion tags; no success toast after edit | [trades/edit/page.js:90,299,421](../frontend/app/trades/edit/page.js#L90) | One shared trade form |

### Add trade — [add-trade/page.js](../frontend/app/add-trade/page.js), [indian-market/add-trade/page.js](../frontend/app/indian-market/add-trade/page.js)

| Sev | Problem | Where | Fix |
|---|---|---|---|
| High | ~22 fields, no visible sections; required psychology fields at the bottom; commission/swap ~150 lines below the P&L they change | [:160-453](../frontend/app/add-trade/page.js#L160) | Steps or collapsible sections; costs beside P&L; one-tap psychology |
| High | Errors only on Save, one toast at a time | [useAddTrade.js:285](../frontend/features/trade/hooks/useAddTrade.js#L285) | Inline errors (copy [RiskLimitsForm.jsx:57](../frontend/features/settings/components/RiskLimitsForm.jsx#L57)) |
| Med | No `inputMode="decimal"` (number keypad on phones); commission/swap accept "e" and "-" | [:443-446](../frontend/app/add-trade/page.js#L443) | Add `inputMode`, block invalid keys |
| Med | Labels not tied to inputs (`htmlFor` missing); 11px labels | [:48-54](../frontend/app/add-trade/page.js#L48) | Use `ui/Field` |
| Med | ~100 lines of Indian code in `/add-trade` that never run | [:139-237](../frontend/app/add-trade/page.js#L139) | Delete, or merge both forms |
| Low | Hint says "hit **Commit**", button says "Save trade"; two screenshot sections; "Setup" and "Setup / Pattern" both exist; after saving you land on Home, not the trade | [:117,386,419,572](../frontend/app/add-trade/page.js#L117), [useAddTrade.js:160](../frontend/features/trade/hooks/useAddTrade.js#L160) | Fix copy; go to the new trade |
| Low | Risk-limits prompt sits above the form and pushes it down | [:105](../frontend/app/add-trade/page.js#L105) | Show after first save |

### Upload trade (screenshot auto-fill) — [upload-trade/page.js](../frontend/app/upload-trade/page.js)

| Sev | Problem | Where | Fix |
|---|---|---|---|
| High | Global CSS reset (Top 15 #7) | [:1526](../frontend/app/upload-trade/page.js#L1526) | Scope it |
| High | Review doesn't show uncertain fields (Top 15 #11) | [:805](../frontend/app/upload-trade/page.js#L805) | Per-field marks |
| Med | Too many steps: confirm modal → extract → accuracy checkbox → save, plus a Pro upsell card with emoji inside the upload card | [:258-302,476-509](../frontend/app/upload-trade/page.js#L258) | Drop the pre-confirm modal; move upsell after save |
| Med | Mistake tags differ from Add trade ("No SL, Sized too big" vs "Overtraded, Held too long"), so mistake analytics splits in two | [:51](../frontend/app/upload-trade/page.js#L51) vs [add-trade:366](../frontend/app/add-trade/page.js#L366) | One shared tag list |
| Med | Error screen shows the raw error message and links Indian users to Forex `/trades`; leaving mid-extraction cancels with no warning | [:1553,1566](../frontend/app/upload-trade/page.js#L1553), [useUploadTrade.js:965](../frontend/features/trade/hooks/useUploadTrade.js#L965) | Friendly copy; market-aware link; leave warning |
| Low | ALL-CAPS mono buttons ("CANCEL UPLOAD"); hard-coded greens/blues/gold | [:1377,1402](../frontend/app/upload-trade/page.js#L1377) | Use `ui/Button` |

### Analytics (Forex) — [analytics/page.js](../frontend/app/analytics/page.js)

| Sev | Problem | Where | Fix |
|---|---|---|---|
| High | "??" icons (Top 15 #1) | [:185-253](../frontend/app/analytics/page.js#L185) | Icons |
| High | 0-trade wall of blanks (Top 15 #12) | [:691](../frontend/app/analytics/page.js#L691) | Early empty state |
| Med | 11 KPIs incl. jargon ("Sharpe Ratio", "Expectancy") + product-talk sections ("Analytics Scope", "premium intelligence module") | [:676-684,864](../frontend/app/analytics/page.js#L676) | 4 headline KPIs + "More stats"; one-line meaning on hover/tap |
| Med | Only a 429 has an error screen (and it replaces the header and nav); other errors show zeros | [:584-612](../frontend/app/analytics/page.js#L584) | `ErrorState` inside the page |
| Med | Global `main { padding:14px !important }` | [:1403-1406](../frontend/app/analytics/page.js#L1403) | Scope it |

### Analytics (Indian) — [indian-market/analytics/page.js](../frontend/app/indian-market/analytics/page.js)

| Sev | Problem | Where | Fix |
|---|---|---|---|
| High | Built differently: own fetch with no cache, errors only in the console (shows zeros), one very long page (~18 blocks), fixed 4-column grid | [:403-429,506](../frontend/app/indian-market/analytics/page.js#L403) | Share Forex's data hook and section layout |
| Med | Different maths from Forex: Expectancy in R here vs $ on Forex; headline is gross "TOTAL P&L" vs Forex "Net P&L" | [:508,547](../frontend/app/indian-market/analytics/page.js#L508) | Same definitions |
| Med | Tooltips use `title=` (don't work on touch) | [:1055-1072](../frontend/app/indian-market/analytics/page.js#L1055) | Tap-to-explain |

### Calendar P&L — [CalendarPnL.jsx](../frontend/features/analytics/components/CalendarPnL.jsx)

| Sev | Problem | Where | Fix |
|---|---|---|---|
| Med | 11px text on phones, 32px nav buttons with no labels, days can't be tapped | [:202-236](../frontend/features/analytics/components/CalendarPnL.jsx#L202) | 44px buttons, aria-labels, tap a day → that day's trades |

### Checklist — [checklist/page.js](../frontend/app/checklist/page.js)

| Sev | Problem | Where | Fix |
|---|---|---|---|
| High | Below 80% only a disabled button (Top 15 #15) | [ChecklistParts.jsx:127](../frontend/features/checklist/components/ChecklistParts.jsx#L127) | Log anyway / Skip |
| Med | Success modal says "A+ setup confirmed" and auto-redirects after 1.8s | [:26,247](../frontend/app/checklist/page.js#L26) | Let the user tap Continue |
| Med | Ticked rules aren't carried into Add/Upload, so the trader ticks them twice | — | Pass checklist result to the form |

### Setups & trading limits
Good: [SetupBuilder.jsx](../frontend/features/setups/components/SetupBuilder.jsx) is the only form with an unsaved-changes guard, and [RiskLimitsForm.jsx](../frontend/features/settings/components/RiskLimitsForm.jsx) is the model form (inline errors, number keypad, "Saved" state). Copy both patterns everywhere.

### Coach chat — [CoachChat.jsx](../frontend/features/coach-chat/components/CoachChat.jsx)

| Sev | Problem | Where | Fix |
|---|---|---|---|
| Med | No Stop while answering, no Copy, no 👍/👎, no "based on your last 30 trades" source line | [CoachMessage.jsx:55-84](../frontend/features/coach-chat/components/CoachMessage.jsx#L55) | Add them |
| Med | Two different "out of questions" banners (purple vs red/ink) | [:554-610](../frontend/features/coach-chat/components/CoachChat.jsx#L554) | One `LockedFeature compact` with the reset date |
| Med | Says "Premium · unlimited questions" — no plan is unlimited | [:212](../frontend/features/coach-chat/components/CoachChat.jsx#L212) | Show the real daily limit |
| Low | Free users can't see remaining questions on phones before sending | [:206-218](../frontend/features/coach-chat/components/CoachChat.jsx#L206) | Always show "3 of 5 left this week" |

### Insights — [intelligence/page.js](../frontend/app/intelligence/page.js)

| Sev | Problem | Where | Fix |
|---|---|---|---|
| High | Links to none of the reports, Mind Score, Missions or Streaks; its Trading DNA card opens Analytics instead of `/trading-dna` | [:146-240,149](../frontend/app/intelligence/page.js#L146) | Make it the real hub |
| Low | Jargon: "Engine", "Data to action loop", "Review Calibration"; mixes `->` and `→` | [:136-240](../frontend/app/intelligence/page.js#L136) | Plain words |
| Med | Indian Intelligence module is a light-only, hand-styled block | [IndianIntelligenceModule.tsx:321,405](../frontend/features/indian-intelligence/components/IndianIntelligenceModule.tsx#L321) | Rebuild with the kit |

### Habit loop — Mind Score, streaks, reflections, missions

| Sev | Problem | Where | Fix |
|---|---|---|---|
| High | **Too many scores**: Mind Score (levels, Mind Wins, weekly focus), weekly reflection score, 3 kinds of streak, missions, Discipline Programme, Discipline score, Psychology score, self-awareness. They're spread over 6 pages with no explanation of how they connect. | [progress/page.js:145-219](../frontend/app/progress/page.js#L145), [streaks/page.js:113](../frontend/app/streaks/page.js#L113), [missions/page.js](../frontend/app/missions/page.js) | **Mind Score = the one score**; streaks and reflection feed it; missions and programme are "what to do next". One Progress page with tabs. |
| Med | "Locked" means both "needs more data" and "needs a paid plan" | [intelligence/page.js:157](../frontend/app/intelligence/page.js#L157), [progress/page.js:106-118](../frontend/app/progress/page.js#L106) | Padlock only for paid; "Needs 3 more trades" with a progress bar for data |
| Med | Reflection history unreachable from the sheet | [ReflectionCard.jsx:152](../frontend/features/reflections/components/ReflectionCard.jsx#L152) | Link it |

### Reports — weekly, DNA, monthly review, coach letter, report card, execution, leak scan, mentor

| Sev | Problem | Where | Fix |
|---|---|---|---|
| High | Findability (section 3) | — | Reports hub |
| High | Weekly report says "Takes a few seconds" but can take up to 2 minutes | [weekly-reports/page.js:506](../frontend/app/weekly-reports/page.js#L506) | Honest time, step-by-step progress text, "you can leave this page" |
| Med | Wait times inconsistent: DNA "up to a minute" (real limit 120s), Monthly review "up to a minute" (130s), Leak Scan (180s) | [trading-dna/page.js:231](../frontend/app/trading-dna/page.js#L231), [leak-scan/page.js:197](../frontend/app/leak-scan/page.js#L197) | One shared "AI is working" component |
| Low | Weekly report reads the AI answer with text matching; on failure the user sees raw JSON-like text | [weekly-reports/page.js:67,111,236](../frontend/app/weekly-reports/page.js#L67) | Check on the server; "Couldn't format, regenerate" |
| Med | Three monthly documents (Monthly review and Coach Letter, both Elite, plus Report Card) overlap | [monthly-review](../frontend/app/monthly-review/page.js), [coach-letter](../frontend/app/coach-letter/page.js) | Label clearly: "Numbers" vs "Letter", or merge |
| Med | Weekly reports and Coach pages use mostly old styling (46 / 23 old tokens) | [weekly-reports/page.js](../frontend/app/weekly-reports/page.js), [coach/page.js:338-470](../frontend/app/coach/page.js#L338) | Migrate |

### Settings — [settings/page.js](../frontend/app/settings/page.js)

| Sev | Problem | Where | Fix |
|---|---|---|---|
| Med | "Trading limits" sits under Notifications; Mentor Share under "Your data"; "Shortcuts" repeats the menu | [:470-527](../frontend/app/settings/page.js#L470) | "Trading rules" group; move Mentor Share; drop Shortcuts |
| Med | Plan names out of date: "Monthly Pro / Annual Pro / Premium Trial", "Unlock after trial" | [:44-46,211](../frontend/app/settings/page.js#L44) | Starter / Pro / Elite |
| Low | Delete account is well protected, but doesn't point to Export first | [DeleteAccountSection.js:324](../frontend/components/DeleteAccountSection.js#L324) | "Export your trades first" link |

### Pricing & paywalls
The Plans page was redesigned on 1 Dec (Free card, comparison table, FAQ). Remaining problems are in section 9.

### Auth & onboarding — 🟢 mostly good
Good: shared form components, correct autofill, password show/hide with labels, live password rules, Enter submits, loading text.

| Sev | Problem | Where | Fix |
|---|---|---|---|
| Med | Login/register errors are toasts, not next to the field | [useLogin.js:341,396,477](../frontend/features/auth/hooks/useLogin.js#L341), [register/page.js:108](../frontend/app/register/page.js#L108) | `Field error=` + inline notice |
| Med | First-login welcome: always dark, hard-coded colours, 11px text, repeats the onboarding market picker | [FirstLoginWelcome.jsx:55-209](../frontend/features/dashboard/components/FirstLoginWelcome.jsx#L55) | Reuse `MarketStep` in `ResponsiveModal`, or remove |
| Low | Reset password: no hidden username field, so password managers don't link it | [reset-password/page.js:116](../frontend/app/reset-password/page.js#L116) | Hidden `autoComplete="username"` |
| Low | Two different "accept terms" error texts | [register/page.js:114,311](../frontend/app/register/page.js#L114) | One string |

### Sidebar / header

| Sev | Problem | Where | Fix |
|---|---|---|---|
| High | No logout at 1024–1279px (Top 15 #6) | [AppSidebar.jsx:104](../frontend/features/shared/components/AppSidebar.jsx#L104) | Keep icons visible |
| Med | Sidebar plan label is "Pro" for **every** paying user (also Starter and Elite) | [AppSidebar.jsx:102](../frontend/features/shared/components/AppSidebar.jsx#L102) | Show the real tier name |
| Low | 769–1023px (tablet): no tabs and no sidebar — only the avatar drawer | [design-system.css:556](../frontend/app/design-system.css#L556) | Compact sidebar from 769px |

---

## 6. Forex vs Indian — where they disagree

| Thing | Forex | Indian | Fix |
|---|---|---|---|
| Journal filters | Long / Short | Wins / Losses / Calls / Puts | One set |
| R:R on trade detail | Planned (from SL/TP) | Actual (from exit) | Show both, labelled |
| Expectancy | In $ | In R | Same unit |
| Headline P&L | Net | Gross ("TOTAL P&L") | Net, with gross underneath |
| Notes on trade detail | Read-only | Editable inline | Editable on both |
| Setup label | "Strategy" (top KPI) | "Setup" (review section) | "Setup" everywhere |
| Analytics data loading | Cached snapshot + error handling | Manual fetch, errors hidden | Shared hook |
| Analytics layout | Split into tabs/sub-pages | One ~18-block page | Shared layout |
| Edit form | Shared checklist, dropdowns | Raw URL box, free text, ALL CAPS | Shared form |
| Row count footer | Yes | No | Both |

**Root cause:** each screen exists twice. Biggest pairs: analytics 1,430 vs 1,781 lines, add-trade 607 vs 1,079, edit 822 vs 778. **Fix (L):** one component per screen with a `market` prop. Dashboard and Insights already work this way.

---

## 7. Accessibility

| Sev | Problem | Count / where | Fix |
|---|---|---|---|
| Med | Focus outline removed (`outline: none`) with no replacement | 42 (≈26 outside admin), e.g. [trades/edit/page.js:623](../frontend/app/trades/edit/page.js#L623), [ReflectionSheet.jsx:346](../frontend/features/reflections/components/ReflectionSheet.jsx#L346), [CoachChat.jsx:450](../frontend/features/coach-chat/components/CoachChat.jsx#L450) | One global `:focus-visible` ring |
| Med | Light grey text `#94A3B8` / `#CBD5E1` on white (~2.6:1 contrast, fails) | 116 uses; worst FirstLoginWelcome, SmartPaywall | Use `--ec-text-3` |
| Med | Clickable `div`s (no keyboard) | 5, e.g. [TradeEvidenceGallery.jsx:157](../frontend/features/trade/components/TradeEvidenceGallery.jsx#L157), [upload-trade:217](../frontend/app/upload-trade/page.js#L217) | `<button>` |
| Med | Icon-only buttons with no label | Gallery close/prev/next ([:170-178](../frontend/features/trade/components/TradeEvidenceGallery.jsx#L170)), header avatar, calendar ‹ › | `aria-label` |
| Low/Med | Tiny text: 10–10.5px in MarketSwitcher, support pages, Indian Intelligence; 11px used 383 times incl. tab labels | [MarketSwitcher.js:166](../frontend/components/MarketSwitcher.js#L166) | 12px minimum for body text |
| Low | Pinch-zoom blocked (`maximumScale: 1`) | [layout.tsx:52](../frontend/app/layout.tsx#L52) | Remove once inputs are 16px |
| Low | Form labels not linked to inputs on old forms | [add-trade/page.js:54](../frontend/app/add-trade/page.js#L54) | Use `ui/Field` |

---

## 8. Mobile & floating widgets

**Stacking order today (z-index):** tab bar 900 · Tilt Guard 900 · upgrade card 900 · Help bubble 880 · tilt break pill 850 · sidebar 950 · header 1000 · SmartPaywall 1000 · modals 1100 · mind reward 1150 · offline banner 1200 · drawer 9999 · toasts 9999 · push toast 10000.

| Sev | Problem | Where | Fix |
|---|---|---|---|
| High | Tilt Guard card, break pill and upgrade card hidden behind the tab bar (Top 15 #2) | [TiltGuardHost.jsx:40](../frontend/features/premium/components/TiltGuardHost.jsx#L40) | Lift above the bar |
| Med | Toasts move above the tab bar only at ≤640px, so at 641–768px they cover the tabs; at ≤640px they cover the Help bubble | [Toast.jsx:62-77](../frontend/features/shared/components/ui/Toast.jsx#L62) | Same 768px breakpoint; shift the bubble while a toast shows |
| Med | Help bubble covers bottom-right content (Load more, sticky save bars, Plans cards, coach input) | [SupportWidget.jsx:624](../frontend/features/support/components/SupportWidget.jsx#L624) | Smaller bubble on phones; hide when a sticky bar is shown |
| Med | Trial banner + rescue banner + header stack to ~140px on phones; the trial banner slides under the header | [TrialCountdownBanner.js:56-61](../frontend/components/TrialCountdownBanner.js#L56) | Not sticky, or inside the header; max one banner |
| Med | Global CSS forces every `<button>` to 48×48 and moves it on press; forces padding on every input. Breaks icon buttons and tabs (11 overrides needed). | [mobile-optimizations.css:21-29,204-210](../frontend/app/mobile-optimizations.css#L21) | Scope to `.ec-btn` / `.ec-input` |
| Med | SmartPaywall and header both z-index 1000 | [SmartPaywall.js:358](../frontend/components/SmartPaywall.js#L358) | Move paywall onto `ResponsiveModal` |
| Low | Small tap targets (32–36px): sidebar icons, header logout/upgrade, setup rule buttons | [PageHeader.jsx:208,222](../frontend/features/shared/components/PageHeader.jsx#L208) | 40px minimum |
| Low | Centred pop-ups ignore the 248px sidebar on desktop (look off-centre) | — | Offset when the sidebar is shown |
| ✅ | Safe areas (notch, home bar) handled well — 33 uses | — | Keep |

---

## 9. Paywalls & upsell

| Sev | Problem | Where | Fix |
|---|---|---|---|
| High | Upgrade buttons go to 2 different places; plan asked twice (Top 15 #13) | — | All → `/pricing` |
| High | Too many upsells at once (Top 15 #14) | — | Upsell budget |
| High | **5 different lock styles**: new `LockedFeature` · hand-made panels in Coach Letter, Report Card, Leak Scan, Mentor Share · inline green rows (Discipline Programme, Loss Debrief, Pre-market Plan) · purple boxes (P&L without mistakes, Mind Score nudge, coach limit) · dark "Upgrade" button | [coach-letter:104](../frontend/app/coach-letter/page.js#L104), [report-card:137](../frontend/app/report-card/page.js#L137), [leak-scan:66](../frontend/app/leak-scan/page.js#L66), [WithoutMistakesCard.jsx:31](../frontend/features/analytics/components/WithoutMistakesCard.jsx#L31), [LossDebriefCard.jsx:65](../frontend/features/trade/components/LossDebriefCard.jsx#L65), [PremarketPlanCard.jsx:54](../frontend/features/dashboard/components/PremarketPlanCard.jsx#L54) | Move all to `LockedFeature`; drop purple |
| Med | Button words vary: "Unlock with X", "See Pro", "Keep Pro", "Upgrade", "Upgrade to X", "Upgrade plan", "Change plan" | [upgradePrompts.mjs:35,65](../frontend/features/premium/utils/upgradePrompts.mjs#L35), [proTaste.mjs:10](../frontend/features/premium/utils/proTaste.mjs#L10) | "Unlock with {Plan}" in context, "See plans" otherwise |
| Med | Paywalls still say "Premium" ("Upgrade to Edgecipline Premium", "3 Months Premium Access") but the plans are Starter/Pro/Elite | [SmartPaywall.js:97,243,372](../frontend/components/SmartPaywall.js#L97), [PlayBillingPaywall.js:134](../frontend/components/PlayBillingPaywall.js#L134), [AppStorePaywall.js:112](../frontend/components/AppStorePaywall.js#L112) | Plan names |
| Med | Welcome screen tells every buyer "Every limit is lifted", including Starter, which still has limits | [PremiumWelcome.jsx:180](../frontend/features/premium/components/PremiumWelcome.jsx#L180) | Build the text from the plan's real limits |
| Med | The 3 paywalls are hard-coded light colours and differ in layout and copy | [SmartPaywall.js:421-593](../frontend/components/SmartPaywall.js#L421) | One shared `PaywallLayout`, store-specific bits only |
| Low | Pro-taste banner hard-codes "₹699"; upgrade card title is in danger red | [proTaste.mjs:4-9](../frontend/features/premium/utils/proTaste.mjs#L4), [UpgradePromptHost.jsx:72](../frontend/features/premium/components/UpgradePromptHost.jsx#L72) | Price from server; neutral colour |

---

## 10. AI output

| Sev | Problem | Where | Fix |
|---|---|---|---|
| High | Coach feed invents evidence/why/action text (Top 15 #8) | [AICoachFeedWidget.jsx:119](../frontend/features/ai-coach/components/AICoachFeedWidget.jsx#L119) | Hide empty fields |
| High | Weekly report "a few seconds" vs up to 2 minutes | [weekly-reports/page.js:506](../frontend/app/weekly-reports/page.js#L506) | Honest time |
| Med | No shared "AI is working" pattern; no "we'll notify you" | DNA, Monthly review, Leak Scan | One component: honest time, step text, leave-and-notify |
| Med | Coach: no Stop/Copy/feedback/source | [CoachMessage.jsx:55](../frontend/features/coach-chat/components/CoachMessage.jsx#L55) | Add |
| Low | Emoji as icons in the coach feed (🧠💡🎯📊🧬), banners (⏰⌛🪄👋🎁) and Mind Score lock (🧠), while the rest of the app uses line icons | [AICoachFeedWidget.jsx:9-15](../frontend/features/ai-coach/components/AICoachFeedWidget.jsx#L9), [RescueBanner.js:29](../frontend/components/RescueBanner.js#L29) | lucide icons |

---

## 11. Copy & naming — one name per feature

| Feature | Names in use today | Use this |
|---|---|---|
| Reports area | Reports, Weekly reports, Weekly review, Review Cycle | **Reports** (area) · **Weekly report** (item) |
| Weekly AI report | Weekly report, Weekly AI report, Weekly review | **Weekly report** |
| Coach Letter | Coach Letter, Your monthly coach letter, AI Monthly Coach Letter | **Coach Letter** |
| Report Card | Report Card, Monthly Report Card | **Report Card** |
| Leak Scan | Leak Scan, Free AI Leak Scan, Free Leak Scan | **Leak Scan** (badge "Free") |
| Trading DNA | Trading DNA, Trading DNA Engine, AI Trading DNA report | **Trading DNA** |
| Morning nudge vs mentor link | "Mentor" means both | **Morning Mentor** (notification) · **Mentor Share** (link) |
| Journal | Journal, trade log (~20 places) | **Journal** |
| Setup | Setup, Strategy, Setup / Pattern | **Setup** |
| Paid plans | Premium, Pro (for everyone), Starter/Pro/Elite | **Starter / Pro / Elite** |
| Save button | Commit, Save trade | **Save trade** |

Also:
- Stop using ALL-CAPS labels and buttons.
- Replace emoji icons with line icons, except where emoji are content (e.g. mood pickers).
- Use `→` everywhere, never `->`.

---

## 12. Fix roadmap

### Quick wins (each S, ~1 week total)
1. "??" icons → line icons (Top 15 #1)
2. Lift Tilt Guard / upgrade card / break pill above the tab bar (#2)
3. Hide market switcher on Add/Upload (#3)
4. Add Missions to the menu (#4)
5. Keep logout/theme in the compact sidebar (#6); show the real plan name
6. Scope Upload's and Analytics' global CSS (#7)
7. Stop inventing coach-feed evidence (#8)
8. Analytics early empty state (#12)
9. Checklist "Log anyway" / "Skip" (#15)
10. Honest AI wait times on Weekly report, DNA, Monthly review, Leak Scan
11. Rename "Premium" → plan names in paywalls, Settings and Coach; fix "unlimited questions"
12. Global `:focus-visible` ring; aria-labels on icon buttons
13. Delete `/upload`, `.disabled.js` paywalls and unused components

### Next 2 weeks (M)
1. **Reports hub** + **Progress** page (#5, habit loop)
2. Unsaved-changes guard + inline validation + required markers on Add/Edit/Upload (#3, #10)
3. Per-field "check this" marks on Upload review (#11)
4. All upgrades → `/pricing`; modal only pays; upsell budget (#13, #14)
5. All locks → `LockedFeature`; one button wording
6. Dark-mode fixes: map old tokens at `:root`, `themed` header by default, fix the white screens (#9)
7. Indian Analytics: error state, shared data hook
8. Toast / Help bubble / banner stacking on phones
9. One shared mistake-tag and emotion list (Add = Upload = Edit)
10. Inline errors on login/register

### Later (L)
1. One screen per feature with a `market` prop (Analytics, Add, Edit, Detail, Journal filters)
2. Migrate remaining pages off old tokens, inline styles and hex colours (start: Upload → Analytics → Weekly reports → Coach → paywalls)
3. Replace ~20 hand-made modals with `ResponsiveModal`; 5 StatCards → 1
4. One shared `PaywallLayout` for web / Play / App Store
5. Simplify the habit system around Mind Score
6. Coach chat: stop, copy, feedback, sources

---

## 13. What's already good — keep these patterns

- **Shared UI kit** (`features/shared/components/ui`): Button, Card, Field, SegmentedControl, ResponsiveModal, EmptyState/ErrorState, Toast.
- **One navigation definition** for sidebar, tabs and drawer.
- **Login / register / reset**: real forms, autofill, password rules, show/hide.
- **Journal shell**: skeletons, 3 empty states, rate-limit countdown.
- **Home dashboard**: loading and error states, separate guided home for new users.
- **RiskLimitsForm**: the model form (inline errors, number keypad, "Saved").
- **SetupBuilder**: the model for unsaved-changes protection.
- **Safe-area handling** on phones.
- **Plans page + `LockedFeature`** (1 Dec): Free card, comparison table, one lock style, "Unlock with {plan}".
- **New report pages** (Execution report, Monthly review) are built on the design system from the start.

---

## 14. Scope notes

- Admin pages (16) were only lightly checked.
- The purple "brain" bubble seen in screenshots is **not in the app code**. It is most likely a browser extension.
- This audit reads the code; it is not a test with real traders. A 5-person usability test on Add trade, Upload and finding Reports would confirm the priorities.
