# Architecture Decisions (`DECISIONS.md`)

## D-01: Do NOT modify `<script id="omniverse-app-script">` internals
- **Decision:** Put all new sprint client code inside a new additive `<script id="omniverse-sprint-modules">` block (and minimal edits inside `<script id="omniverse-core-modules">` only where hooking existing `AdminConsole` / `AuthGate`).
- **Reason:** `tests/test_apps_script_standalone.mjs` enforces a strict byte ceiling (`< 287,163` chars) on `omniverse-app-script` (currently `287,151` chars). It also preserves golden rule #1 (zero regressions in core app/player).
- **Alternative:** Refactoring `omniverse-app-script` directly — rejected due to regression risk and test ceiling.

## D-02: Do NOT add `https://www.googleapis.com/auth/drive` or `userinfo.email` to `appsscript.json` silently
- **Decision:** Keep existing `oauthScopes` (`spreadsheets.currentonly`, `script.external_request`, `drive.file`, `script.scriptapp`) untouched during autonomous deployment.
- **Reason:** Adding a new OAuth scope invalidates headless Web App execution until the owner manually clicks "Review permissions → Allow" inside the Apps Script editor. Instead, `ss.getOwner().getEmail()` already resolves the admin email with `spreadsheets.currentonly` (live verified!), and the Drive backup full-scope requirement is reported under `NEEDS YOU`.
- **Alternative:** Adding `drive` scope now — rejected because it would cause an outage on the live app until manual re-auth.

## D-03: Role compatibility (`Blocked` ↔ `suspended`, `Pending` supported)
- **Decision:** Accept both `Blocked` and `suspended` in backend access enforcement (treating both as blocked/revoked), while adding `pending` for `approval_required` / `invite_only` signup modes.
- **Reason:** Preserves 100% backward compatibility with existing tests and `App Users` rows created in earlier sprints.
- **Alternative:** Renaming `Blocked` everywhere — rejected as breaking.

## D-04: Player `postMessage` Event Support (Honest Mode Selection)
- **Decision:** Passive `postMessage` listener checks for `{ type/event: 'timeupdate' | 'ended' }` from allowlisted origins ONLY. Because third-party cross-origin Anikoto/Megaplay embeds do **not** emit standardized `postMessage` playback events, the app uses the honest **fallback mode**: Page Visibility screen-time tracking + explicit **"Mark Watched & Next Ep"** / 10-second binge countdown prompt.
- **Reason:** Never fake exact iframe timestamps when the embedded origin does not emit them.
- **Alternative:** Polling cross-origin `iframe.contentWindow` — blocked by browser Same-Origin Policy.

## D-05: Keep Production `/exec` URL intact while updating Staging independently
- **Decision:** Use the existing non-production deployment `AKfycbwkixosfdad5QPSG4w0lScrGoeOP0tWXyAUb2ivNmDORvyGPJrpPC1DZngnbGDTu6rsBw` as **STAGING** and `AKfycbz92hp85m9l2jA64MnFRMs2gtzLbU0mUQVaUedlg8nl1gtE7ay6IGN4cxfswFAd1Jb1Kg` as **PRODUCTION** (previous version: `@69`).
- **Reason:** Avoids creating clutter deployments and keeps the URL baked into the Android APK and GitHub Pages stable.
- **Alternative:** Creating a new deployment ID per sprint — rejected because it leaks unused deployments.

## D-06: Privacy-first `AuditLog` & Public Repo Safety
- **Decision:** Never log secrets, session tokens, API keys, or full stack traces into `AuditLog`, `ErrorLog`, or markdown reports. Never commit `backup/`, `.clasp.json`, `.clasprc.json`, or personal emails into this public GitHub repo.
- **Reason:** The GitHub repo is public for easy friend access; Sheets stay private and unshared.
