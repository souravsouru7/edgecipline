# Edgecipline: Tutorial Video Plan

Every video opens with **the problem a trader has**, then shows how the app solves it. They're recorded at phone size (1080x2400) with Malayalam voiceover; English trading terms stay in English.

## Video list

| # | Video | Problem it solves (the hook) | What it shows | Length | Status |
|---|---|---|---|---|---|
| 1 | **Forex onboarding + first trade** | "I repeat the same mistakes" | Sign up → Forex → setup → screenshot upload → save → dashboard | 2:25 | ✅ Done |
| 2 | **Indian market onboarding** | Same problem, for F&O traders | Indian market → setup → Zerodha/Upstox screenshot upload | ~2 min | ⬜ To do |
| 3 | **Pre-trade checklist** | "I enter trades on impulse" | Checklist before every trade, psychology check, reminder setting | ~1 min | ⬜ To do |
| 4 | **Manual trade entry + editing** | "No screenshot, or the AI got a field wrong" | Add trade manually, view trade, edit trade | ~1 min | ⬜ To do |
| 5 | **Psychology + Mind Score** ⭐ main USP | "My emotions blow my account" | Psychology analytics, cost of emotions in money, psychology timeline, Mind Score progress | ~1.5 min | ⬜ To do |
| 6 | **Mistakes & patterns** | "I don't know where I'm losing money" | Mistakes analysis, pattern finder, intelligence | ~1 min | ⬜ To do |
| 7 | **AI Coach** | "Nobody reviews my trading" | AI coach chat, AI insights | ~1 min | ⬜ To do |
| 8 | **Discipline, streaks & missions** | "I can't stay consistent" | Discipline score, streaks, missions, daily reflection | ~1 min | ⬜ To do |
| 9 | **Trading DNA** | "What kind of trader am I?" | Trading DNA profile + share card | ~45 sec | ⬜ To do |
| 10 | **Weekly report** | "I never review my week" | Weekly performance report | ~45 sec | ⬜ To do |
| 11 | **Trading limits + notifications** | "I overtrade and revenge trade" | Daily trade/loss limits, smart notifications | ~45 sec | ⬜ To do |
| 12 | **Help & account** (optional) | "Where do I get help?" | Support tickets, profile, settings | ~45 sec | ⬜ To do |
| ⭐ | **Full app tour** | Everything in one video | Onboarding + highlights of 5, 7, 8 | ~3 min | ⬜ To do |

## Where to use them

- **Full app tour:** Play Store / App Store preview, website, YouTube.
- **Videos 2–11:** short Instagram Reels and YouTube Shorts, one feature each.
- **Videos 1–4:** in-app help, plus a link in the welcome email for new users.

## App screens for each video

| # | Routes |
|---|---|
| 1 | `/register` → `/onboarding` → `/setups?onboarding=1` → `/upload-trade?onboarding=1` → `/trades` → `/dashboard` |
| 2 | `/onboarding` (Indian) → `/indian-market/setups` → `/indian-market/upload-trade` (broker selection required) |
| 3 | `/checklist`, `/checklist/psychology`, `/settings/checklist-reminder` |
| 4 | `/add-trade`, `/trades/view`, `/trades/edit` |
| 5 | `/analytics/psychology`, `/analytics/psychology-cost`, `/psychology-timeline`, `/progress` |
| 6 | `/analytics/mistakes`, `/analytics/patterns`, `/intelligence` |
| 7 | `/coach`, `/analytics/ai-coach`, `/analytics/ai-insights` |
| 8 | `/discipline`, `/streaks`, `/missions`, `/reflection` |
| 9 | `/trading-dna`, `/trading-dna/share` |
| 10 | `/weekly-reports` |
| 11 | `/settings/trading-limits`, `/settings/notifications` |
| 12 | `/support`, `/profile`, `/settings` |

## What's needed before recording

- **Video 2:** one Indian broker P&L screenshot (Zerodha or Upstox) in Downloads.
- **Videos 5–10:** a demo account with history. Create a fresh account through Register, then:
  - `node backend/scripts/seedDummyTrades.js <demo-email>`: 15 days of sample trades. **Always pass the email**; with no email it falls back to a real user.
  - `node backend/scripts/grantSubscription.js <demo-email> 30`: removes the free-tier limit so no paywall appears mid-video.
- **ElevenLabs:** the account had a failed payment on 2026-11-27. Pay the latest invoice before generating new voiceovers.

## How each video is made

1. **Record:** Playwright drives the built app (`frontend/out`) served at `https://localhost`, which the production API allows. The phone viewport is 412x915 and is captured as HD frames through Chrome's screencast (about 1080x2400). A tap dot shows every touch, and text is typed letter by letter.
2. **Check:** pull a frame every 2 seconds to confirm the mobile layout, real data, no error toasts and no paywall.
3. **Script:** write the Malayalam narration problem-first, with each line timed to the second its action appears on screen. Use one line per scene.
4. **Voice:** generate in ElevenLabs (Eleven v3, deep calm voice, Stability ~50, Style ~20).
5. **Sync:** split the voiceover at its pauses, place each line at its visual, and level the volume to -16 LUFS.

## Known app issues found while recording

- A new account **can't save a trade dated before its signup date** ("Trade date cannot be before your account creation date"). A new user uploading an older trade gets blocked on their very first upload.
- AI extraction varies between runs: sometimes it misses the stop loss, and sometimes it fills today's date instead of the trade's date.
- The Mind Score toast on the dashboard is cut off at the right edge on a 412px-wide phone.

## Finished files

- `Desktop/edgecipline-forex-tutorial.mp4`: video 1, no voice
- `Desktop/edgecipline-forex-tutorial-malayalam.mp4`: video 1 with Malayalam voiceover
- `Desktop/edgecipline-forex-tutorial-script-malayalam.md`: video 1 script with timings
