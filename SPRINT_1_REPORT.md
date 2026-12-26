# Sprint 1 Report — Security Baseline & AuditLog

- **Branch:** `ott-upgrade` | **Tag:** `sprint-1`
- **Visible UI Changes:** None (pure additive security foundation).

## Changes
- **`apps_script/Code.gs`:**
  - Added hidden append-only `AuditLog` tab + `appendAuditLog_()` logging logins, `view_as` peeks, status changes, forced sign-outs, security self-tests, and `403` RBAC denials.
  - Added hidden `ErrorLog` tab + `appendErrorLog_()` + `redactInternalError_()` stripping stack traces and token-like values in `jsonErrorOutput_`.
  - Added `sanitizeSheetFormulaText_()` neutralizing `=`, `+`, `-`, `@`, `\t`, `\r` formula injection (never applied to protected `B/F/G` formula columns).
  - Added `ALLOWED_PLAYER_HOSTS_` + `isAllowedPlayerHost_()` wrapper (no edits inside protected player code) + `checkPlayerHost` action.
  - Added explicit `requireUser_()` helper and admin-only `runSecuritySelfTest()`.
- **`tests/test_sprint_features.mjs`:** Automated security, RBAC denial logging, host allowlist, error redaction, and tab isolation tests.

## Test Results
- `node --test tests/test_sprint_features.mjs tests/test_mobile_capacitor.mjs`: **12/12 passed**
