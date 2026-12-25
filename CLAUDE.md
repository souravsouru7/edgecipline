# Edgecipline — rules for every change

Read this before touching anything in `frontend/`. Background and file-by-file findings: `docs/ui-ux-audit-2026-12-01.md`.

## Components
- Use the kit: `import { … } from "@/features/shared/components/ui"` — Button, Card, Field, SegmentedControl, ResponsiveModal, EmptyState, ErrorState, Toast, Spinner, StatCard. For paid locks use `features/premium/components/LockedFeature`.
- Never hand-build a modal, button, lock, spinner, stat card or empty state. If the kit lacks something, add it to the kit.
- Forex and Indian market: one component with a `market` prop, not two copies.

## Colour
- Only `var(--ec-*)` tokens. No hex, no `var(--lg-*)`, no `var(--color-*)`, no light-only fallbacks like `var(--lg-card, #FFF)`.
- One accent: green. No purple (`#8B5CF6`) anywhere.
- Green/red only for P&L and win/loss.
- Every screen must work in dark mode (the default) and light mode.

## Type & spacing
- Font: Inter only. No Plus Jakarta Sans.
- Type scale: 12 / 14 / 16 / 20 / 24 / 32. Nothing below 12px for body text.
- Spacing scale: 4 / 8 / 12 / 16 / 24 / 32.
- Sentence case. No ALL-CAPS labels or buttons.
- One big number per screen; everything else quieter.

## Icons
- lucide only. No emoji as icons (emoji allowed only as content, e.g. the mood picker).

## Styling
- No new inline `style={{}}` for colour or spacing.
- No unscoped global CSS (`*`, `main`, `button`, `input`, `body`) inside page or component files.

## Accessibility
- Never remove focus outlines without a `:focus-visible` replacement.
- Icon-only buttons need `aria-label`.
- Clickable things are `<button>` or `<a>`, never `<div>`.
- Tap targets at least 40px. Labels tied to inputs (use `Field`).
- Number inputs use `inputMode="decimal"`.

## Forms
- Inline errors under fields, scroll to the first error, mark required fields.
- Unsaved-changes guard on every form (pattern: `SetupBuilder`).
- Model form: `RiskLimitsForm`.

## Names (use exactly)
Journal · Setup · Save trade · Reports · Weekly report · Report Card · Coach Letter · Monthly review · Execution report · Trading DNA · Leak Scan · Mind Score · Morning Mentor · Mentor Share.
Plans: Free / Starter / Pro / Elite. Never "Premium". Never "unlimited" unless it really is.

## Copy
- Plain words, calm coach tone. No product-speak ("Engine", "intelligence module", "Data to action loop").
- Use `→`, never `->`.

## AI output
- Never show placeholder or invented text when the AI returned nothing — hide the field.
- Show honest wait times that match real timeouts; say the user can leave the page.

## Upsell & paywall
- Every upgrade goes to `/pricing` (plan preselected). The modal only confirms and pays.
- Max one banner and one upsell prompt per session.
- Never block logging a trade behind a paywall.
- Button text: "Unlock with {Plan}" in context, "See plans" otherwise.

## Rewards
- Reward discipline (followed rules, journaled, sat out on purpose), never number of trades or winning.
- Celebrations stay calm: a check, a haptic, one line. No confetti.

## Backend rules
Read this before touching anything in `backend/`.
- Route → controller → service → repository. No model calls in new controllers.
- Forex and Indian market: one function that takes the market, not two copies.
- Slow work (AI, images, bulk sends) goes to a queue in `queues/` with a worker, not inside the request.
- A new scheduled job goes in `jobs/`, is started from `jobs/index.js`, and takes a lock (`withCronLock` or `runLocalTimeJob`). Loop over users with `runCronWithMetrics`, not one by one.
- Reads that can grow need a limit, only the fields used, and an index. When capping, sort newest first.
- Don't add an index that is only the start of a longer one.
- Tests go in `backend/__tests__/`. Jest runs nothing else.

## Working rules
- Don't change business logic or API calls unless the fix needs it.
- One commit per fix. Run lint and build after each.
- `npm run lint` + `npm run lint:css` enforce colours, focus rings and kit buttons (`frontend/eslint-rules/README.md`). New code: zero `ec/` errors. Never add files to the baselines.
- Ask before deleting any file.
- After each task, list what to test by hand: phone width, laptop width (1024–1279px), dark mode.
