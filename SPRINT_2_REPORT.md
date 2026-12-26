# Sprint 2 Report — Admin Console Upgrades & Global Controls

- **Branch:** `ott-upgrade` | **Tag:** `sprint-2`

## Changes
- **`apps_script/Code.gs`:**
  - Hidden `AppSettings` tab + `getGlobalSettings` / `saveGlobalSettings` (`signupMode`: `open` / `invite_only` / `approval_required`, `inviteAllowlist`, `maintenanceMode`, `maintenanceMessage`, `announcementEnabled`, `announcementText`, `announcementVersion`).
  - Public safe `publicSettings` exposed in `getAuthConfig` / `getPublicSettings` (no secrets).
  - Hidden `Feedback` tab + user-callable rate-limited `submitUserFeedback` (formula-injection safe) + admin-only `listFeedback` / `updateFeedbackStatus` (`new`/`seen`/`done`).
  - Admin-only `getAuditLog`, `getErrorLog`, `getAdminDashboardStats` (total/active today/7d/new signups/episodes/top anime/error count/new feedback).
  - Admin-only `exportUserWatchlistJson`, `resetUserWatchlist` (clears writable A/C:E/H:P only, preserves B/F/G formulas, blocks resetting admin master tab), `archiveUserWatchlistTab` (renames & hides `Archive_*`, preserves data, blocks archiving master tab).
- **`tests/test_sprint_features.mjs`:** Full Sprint 2 unit & RBAC tests.

## Test Results
- `node --test tests/test_sprint_features.mjs tests/test_mobile_capacitor.mjs`: **13/13 passed**
