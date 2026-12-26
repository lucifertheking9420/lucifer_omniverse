# Sprint 4 Report — OTT UI/UX Polish, Announcement Banner, Self-Service Hub & Admin Suite UI

- **Branch:** `ott-upgrade` | **Tag:** `sprint-4`
- **Architecture:** Zero edits inside protected `<script id="omniverse-app-script">` (`287,151` chars preserved). All UI extensions live cleanly inside `<script id="omniverse-sprint-modules">` + additive CSS variables.

## Changes
- Added `--omni-tap-min: 44px`, `--omni-ambient-glow`, dismissible `AnnouncementBanner`, floating `✦ Hub` (`SelfServiceHub`: Profile, Stats, Feedback/Bug/Request Anime, Export My Data, Request Data Deletion, Surprise Me, Achievements, Wrapped card, Help/What's New), and `AdminSuite` (Dashboard KPIs, Feedback Inbox, Global Controls, AuditLog/ErrorLog Viewer, Security Self-Test).
- Strictly XSS-safe (`esc()` on every dynamic string).
- Synced to `mobile/www/index.html` via `node mobile/scripts/sync-web.mjs`.
