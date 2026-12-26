# Deployment Log (`DEPLOY.md`)

## Environments
- **Production Deployment ID:** `AKfycbz92hp85m9l2jA64MnFRMs2gtzLbU0mUQVaUedlg8nl1gtE7ay6IGN4cxfswFAd1Jb1Kg`
  - **URL:** `https://script.google.com/macros/s/AKfycbz92hp85m9l2jA64MnFRMs2gtzLbU0mUQVaUedlg8nl1gtE7ay6IGN4cxfswFAd1Jb1Kg/exec`
  - **Baseline / Previous Version:** **`@69`** (`de55f6d` — `fix(auth): authDiag + spreadsheet_owner fallback + tab pinning`)
- **Staging Deployment ID:** `AKfycbwkixosfdad5QPSG4w0lScrGoeOP0tWXyAUb2ivNmDORvyGPJrpPC1DZngnbGDTu6rsBw`
  - **URL:** `https://script.google.com/macros/s/AKfycbwkixosfdad5QPSG4w0lScrGoeOP0tWXyAUb2ivNmDORvyGPJrpPC1DZngnbGDTu6rsBw/exec`
  - **Baseline Version:** `@2` (to be updated per sprint)
- **GitHub Pages Live OTA URL:** `https://lucifertheking9420.github.io/lucifer_omniverse/`
- **Connected Android Device:** `912521010039` (`NX789J`, Android 16) via `~/Android/Sdk/platform-tools/adb`

## Sprint Deployments
| Sprint | Tag | Commit | Staging Version | Production Version | Verified |
|---|---|---|---|---|---|
| Baseline | `baseline-working` | `de55f6d` | `@2` | `@69` | Yes (54 JS + 32 Python + Live Diagnostics healthy) |
| Sprints 0–7 | `sprint-0` .. `sprint-7` | `0d65f1a` | **`@70`** | **`@71`** | Yes (58 JS + 32 Python + ruff + Live Staging `@70` + `runSecuritySelfTest` + `runBackendDiagnostics` healthy) |

## Previous Production Version (Rollback Target)
- **`@69`** (`AKfycbz92hp85m9l2jA64MnFRMs2gtzLbU0mUQVaUedlg8nl1gtE7ay6IGN4cxfswFAd1Jb1Kg`, tag `baseline-working`, commit `de55f6d`)
