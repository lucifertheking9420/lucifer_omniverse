# Sprint 3 Report — User Self-Service & Signup/Maintenance Gates

- **Branch:** `ott-upgrade` | **Tag:** `sprint-3`

## Changes
- **`apps_script/Code.gs`:**
  - Added `exportMyWatchlist()` (strictly exports caller's own tab, audited).
  - Added `requestDeleteMyData(confirmed)` (files a soft-delete ticket in `Feedback`, logs to `AuditLog`, blocks master admin tab deletion, preserves undo window).
  - Enforced `maintenanceMode` (admins bypass) and `signupMode` (`invite_only` allowlist check & `approval_required` Pending flow) inside `handleAuthGoogleSignIn_`.
- **`tests/test_sprint_features.mjs`:** Self-service export isolation & delete-request safety tests.

## Test Results
- Verified via `node --test tests/test_sprint_features.mjs`.
