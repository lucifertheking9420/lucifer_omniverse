# Sprint 5 Report — Watching Experience Wrapper (Zero Edits Inside Protected Player)

- **Branch:** `ott-upgrade` | **Tag:** `sprint-5`

## Changes
- Added `OmniverseSprintModules.PlayerExtras` (outside protected Anikoto/Megaplay player internals):
  - Passive `postMessage` probe from allowlisted hosts only (honest default: `fallback_visibility`, matching `DECISIONS.md` D-04).
  - Client-side `isAllowedHost()` embed host guard.
  - Sleep Timer (`startSleepTimer` / `cancelSleepTimer`).
  - Timestamp/Episode Bookmarks persisted in `localStorage` (`omni_bookmarks_v1`).
- Added `OmniverseSprintModules.VoiceSearch` wrapper (Web Speech API with graceful unsupported fallback).
