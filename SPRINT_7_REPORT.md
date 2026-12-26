# Sprint 7 Report — Opt-In Social, Digest Preview & Release Readiness

- **Branch:** `ott-upgrade` | **Tag:** `sprint-7`

## Changes
- **`apps_script/Code.gs`:**
  - Added `saveSocialSettings(optIn)` (default **OFF**).
  - Added `getOptInLeaderboard()` returning **only** explicitly opted-in users with display name + episode count (**zero emails exposed**).
  - Added `getWeeklyDigestPreview()` computing user's weekly ongoing summary and reporting whether `TELEGRAM_BOT_TOKEN` / `RESEND_API_KEY` credentials are configured (`NEEDS YOU` if unset).
- **`tests/test_sprint_features.mjs`:** Verified leaderboard default-OFF privacy & zero email leakage.
