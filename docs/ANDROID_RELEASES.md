# Publishing Android Releases (Auto-Populates Admin Dropdown)

Every tagged GitHub Release containing **`lucifer-omniverse.apk`** (plus `version.json`) automatically appears inside **Admin Command Center → Releases** on Android.

The server strictly validates every APK URL with a `HEAD` request (`HTTP 200`/`206`) before staging Canary or promoting to Stable, and the dropdown **only lists real published GitHub Releases** — phantom/unbuilt version numbers cannot be staged.

## 1. Bump Version in `mobile/android/app/build.gradle`
```gradle
versionCode 3        // Always increase monotonically for in-place upgrades
versionName "1.1.1"  // Semver display label (must match the git tag)
```

## 2. Tag & Push (Automated Pipeline)
```bash
git add mobile/android/app/build.gradle
git commit -m "chore(android): bump to v1.1.1 (code 3)"
git push origin main
git tag v1.1.1 && git push origin v1.1.1
```

GitHub Actions (`.github/workflows/android-release.yml`) automatically:
1. Validates the tag matches `versionName` in `mobile/android/app/build.gradle`.
2. Syncs `mobile/www/index.html` and Capacitor Android assets.
3. Restores the consistent signing keystore from the encrypted `ANDROID_DEBUG_KEYSTORE_BASE64` GitHub secret (never committed).
4. Builds the signed APK, names it `lucifer-omniverse.apk`, and computes its SHA-256.
5. Generates `version.json`, publishes the GitHub Release, and verifies `curl -I -L` returns **HTTP 200**.

## 3. Roll Out From Your Phone
1. Open **Admin Command Center → Releases** → tap **↻ Sync GitHub**.
2. Pick `v1.1.1 (code 3) • Dec 26` from the **Select Release** dropdown.
3. Tap **Stage Canary (Admin)** → install/verify on your phone → tap **Promote Canary to Stable** (or **Set as Stable (All Users)**).
4. Use **Clear Canary** anytime to remove a staged canary; any canary whose asset returns HTTP 404/410 is also auto-cleared on sync.

> **Rollback Note:** Android blocks in-place installs when the target `versionCode` is lower than the installed `versionCode` (`INSTALL_FAILED_VERSION_DOWNGRADE`). Selecting an older version updates the server/manifest rollback target; to roll back phones already on a newer build without uninstalling, publish a hotfix with a higher `versionCode` containing the reverted code.
