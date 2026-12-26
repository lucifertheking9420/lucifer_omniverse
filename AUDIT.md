# Audit Report — Lucifer Omniverse (Sprint 0)

Generated: 2026-12-26 | Branch: `ott-upgrade` | Baseline tag: `baseline-working` (`de55f6d`)

## 1. Repository Structure
- `apps_script/Code.gs` (~9,644 lines): Primary Google Apps Script V8 backend (Sheet CRUD, Auth, Admin, Anikoto/Megaplay AES-256-CBC resolver, Kitsu/MAL/Jikan/AniList enrichment, Drive backup, Movies mode, Multi-season consolidation).
- `apps_script/Index.html` (~17,140 lines): Single-file `HtmlService` SPA containing:
  - `<script id="omniverse-core-modules">` (~361 KB): `AppConfig`, `AuthGate`, `AdminConsole`, `ClientCache`, `SkeletonUI`, `HomeFeed`, `ContinueWatchingView`, `UserSettings`, `WatchStats`, `CustomLists`, `ReleaseTracker`, `BackupExport`, `SheetHealthScanner`, `MoviesModule`, `Player.Engine`, etc.
  - `<script id="omniverse-app-script">` (~287,151 chars; test ceiling `< 287,163` chars): Core state & orchestration. **Keep untouched.**
- `apps_script/appsscript.json`: Timezone `Asia/Kolkata`, runtime `V8`, webapp `executeAs: USER_DEPLOYING` (`Execute as: Me`), `access: ANYONE_ANONYMOUS` (`Who has access: Anyone`).
  - Current `oauthScopes`: `spreadsheets.currentonly`, `script.external_request`, `drive.file`, `script.scriptapp`.
- `mobile/`: Capacitor Android app (`com.lucifer.omniverse`) loading live GitHub Pages OTA (`https://lucifertheking9420.github.io/lucifer_omniverse/`). `mobile/scripts/sync-web.mjs` copies `apps_script/Index.html` + `mobile-bridge.js` into `mobile/www/index.html`.
- `cloudflare_worker/proxy.js`: Token-authenticated HLS/media proxy with SSRF guard and `caches.default` caching.
- `tests/`: Node test suites (`test_apps_script_standalone.mjs`, `test_cloudflare_proxy.mjs`, `test_mobile_capacitor.mjs`) — **54/54 passing at baseline**.
- `backend/`: Optional FastAPI companion backend (`pytest`: **32 passing**, `ruff`: **clean**).

## 2. Sheet Structure
- **`Anime Watchlist`** (Master Admin tab — **PROTECTED**):
  - KPI Row 5 (`A5:J5`): `totalSeasons`, `completedAnime`, `episodesWatched`, `hoursWatched`, `activeSeries`, `averageRating`.
  - Header Row 8; Records Rows 9–77 (primary 9–58, reserved 59–77).
  - Writable cols: `A, C, D, E, H, I, J, K, L, M:P`.
  - Protected formula cols: `B` (Cover MAP/IMAGE), `F` (Progress %), `G` (Sparkline).
- **`Movies Watchlist`**: Header Row 1, Records Row 2+.
- **`App Users`** (hidden registry, 13 cols): `gmail | displayName | role | status | sheetName | proxyAllowed | currentAnime | currentEpLabel | lastWatchingAt | sessionHash | sessionExpiresAt | createdAt | lastActiveAt`.
- **`Custom Lists`**, **`Metadata IDs`**: Admin auxiliary sheets.
- **Per-user tabs**: Cloned on first onboarding as `Watchlist_<SafeName>_<EmailPrefix>` (headers + KPI formulas + F/G templates only; never copies admin anime rows).
- **Duplicate admin tab detected (not deleted)**: `Watchlist_Lucifer_lucifertheki`.

## 3. Identity & Auth Model Today
- Google Sign-In ID token verified server-side via Google `tokeninfo` (`aud` checked against comma-separated `GOOGLE_CLIENT_ID` Script Property, `iss`, `exp`, `email_verified === true`).
- Opaque session tokens stored strictly as SHA-256 hashes (`sessionHash`) + expiry (`sessionExpiresAt`) in hidden `App Users`.
- Admin resolution (`getAdminResolutionInfo_`) checks in order: `ADMIN_EMAIL` Script Property → `Session.getEffectiveUser().getEmail()` → `Session.getActiveUser().getEmail()` → `SpreadsheetApp.getActiveSpreadsheet().getOwner().getEmail()` (verified live: `adminEmailSource: "spreadsheet_owner"`).
- Backward-compatible `MOBILE_API_KEY` resolves strictly to Admin.
- Client-supplied `sheetName`/`email`/`role` are never trusted; `doPost`/`doGet` strip `sheetName` for admin requests.

## 4. Security Review (Baseline Gaps)
| Severity | Finding | Plan |
|---|---|---|
| High | No append-only `AuditLog` recording logins, role changes, suspensions, view-as peeks, exports, or unauthorized `403` admin attempts | Sprint 1: Add hidden `AuditLog` + `appendAuditLog_()` |
| High | No formula injection guard (`= + - @`) on user-supplied text fields (display names, feedback, notes) | Sprint 1: Add `sanitizeSheetFormulaText_()` on non-formula writable cells |
| Medium | Errors in `jsonErrorOutput_` are not logged to a hidden `ErrorLog` sheet; raw message could expose internals | Sprint 1: Add hidden `ErrorLog` + `redactInternalError_()` |
| Medium | `ADMIN_ONLY_ACTIONS_` / `requireAdmin_` exists, but no explicit `requireUser_()` helper and no automated security self-test RPC | Sprint 1: Add `requireUser_()` + `runSecuritySelfTest()` |
| Medium | Player embed URLs lack an explicit host allowlist wrapper | Sprint 1 & 5: Add `ALLOWED_PLAYER_HOSTS_` + `isAllowedPlayerHost_()` wrapper (no edits inside protected player code) |
| Medium | `.gitignore` did not exclude `backup/`, `.clasp.json`, `.clasprc.json`, `*.idsig`, `Pasted image.png` | Sprint 0: Updated `.gitignore` |
| Low | `drive.file` scope blocks `DriveApp.getFoldersByName()` in live `omniverseRunDriveBackupNow` | Logged in `DECISIONS.md` & `NEEDS YOU` (do not silently add new scopes that break live Web App auth) |
| Low | Roles only cover `admin`/`user` + `Active`/`Blocked` (missing `pending`/`suspended` labels and signup modes) | Sprint 1 & 2: Additive role aliasing (`Blocked` ↔ `suspended`) + `AppSettings` tab |

## 5. Feature Status Table (IDEMPOTENT Audit)
| Story / Capability | Status | Action |
|---|---|---|
| Google Sign-In + server ID token verify | EXISTS | Keep untouched |
| Hidden `App Users` registry + isolated tabs | EXISTS | Extend additively for `pending`/`suspended` |
| Admin-first tab pinning (`Anime Watchlist`) | EXISTS | Keep verified (`@69`) |
| `LockService` + `CacheService` rate limit | EXISTS | Keep untouched |
| `AuditLog` (append-only, hidden) | MISSING | Build (Sprint 1) |
| `ErrorLog` (hidden) + error redaction | MISSING | Build (Sprint 1) |
| Formula injection sanitization (`= + - @`) | MISSING | Build (Sprint 1) |
| Player embed host allowlist wrapper | MISSING | Build (Sprint 1 & 5) |
| `AppSettings` (signup modes, maintenance, flags, announcement) | MISSING | Build (Sprint 2) |
| `Feedback` inbox (user submit + admin status) | MISSING | Build (Sprint 2) |
| Admin Dashboard stats + per-user export/reset/archive | PARTIAL | Fill gaps in `AdminConsole` (Sprint 2) |
| AuditLog / ErrorLog viewer in Admin Console | MISSING | Build (Sprint 2) |
| User self-service: Settings, Onboarding, Stats, Custom Lists | EXISTS | Keep untouched |
| User self-service: Feedback/Request form, Help/FAQ, What's New, Bell, Export/Delete My Data, Pending/Suspended screens | MISSING | Build (Sprint 3) |
| Hero carousel, snap-scroll rows, details sheet, filters, dark+cyan OLED theme | EXISTS | Keep untouched |
| Voice search, ambient poster glow, 44px tap targets | PARTIAL | Additive polish (Sprint 4) |
| Player shell, Ep drawer, fullscreen/landscape lock, wake lock, mini resume bar | EXISTS | Keep untouched |
| Player `postMessage` probe + honest fallback, sleep timer, binge countdown, bookmarks | MISSING | Wrap outside player (Sprint 5) |
| Watch stats, recommendations, Because You Watched, airing tracker | EXISTS | Keep untouched |
| Surprise Me, Achievements/Streaks badges, Wrapped share card | MISSING | Build (Sprint 6) |
| Daily Drive backup (code exists; scope limited to `drive.file`) | PARTIAL | Document in `NEEDS YOU` (Sprint 7) |
| Opt-in social leaderboard (default OFF) + weekly digest preview | MISSING | Build (Sprint 7) |
| `SheetCacheService` + `localStorage` + optimistic rollback + Jikan/AniList | EXISTS | Keep untouched |
