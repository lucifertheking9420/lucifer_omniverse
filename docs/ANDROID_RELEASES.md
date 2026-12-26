# Publishing Android Releases (Auto-Populates Admin Dropdown)

Every tagged GitHub Release containing an `.apk` asset (plus optional `version.json`) automatically appears inside **Admin Command Center → Releases** on Android — no manual URL or SHA-256 pasting required.

## 1. Bump Version in `mobile/android/app/build.gradle`
```gradle
versionCode 2        // Always increase monotonically for in-place upgrades
versionName "1.1.1"  // Semver display label
```

## 2. Build & Compute SHA-256
```bash
cd mobile && npx cap copy android
cd android && ./gradlew assembleDebug
APK="app/build/outputs/apk/debug/app-debug.apk"
SHA256=$(sha256sum "$APK" | awk '{print $1}')
```

## 3. Generate `version.json` & Tag/Publish to GitHub Releases
```bash
cat > /tmp/version.json <<EOF
{
  "versionCode": 2,
  "versionName": "1.1.1",
  "apkUrl": "https://github.com/lucifertheking9420/lucifer_omniverse/releases/download/v1.1.1/app-debug.apk",
  "sha256": "${SHA256}",
  "changelog": "Short summary of changes"
}
EOF

git tag v1.1.1 && git push origin v1.1.1
gh release create v1.1.1 "$APK" /tmp/version.json \
  --title "v1.1.1" \
  --notes "versionCode: 2 — Short summary of changes"
```

## 4. Roll Out From Your Phone
1. Open **Admin Command Center → Releases** → tap **↻ Sync GitHub**.
2. Pick `v1.1.1 (code 2) • ...` from the **Version History Dropdown**.
3. Tap **Stage Canary (Admin)** → **Install on My Phone** → verify → tap **Promote to Everyone (Stable)**.

> **Rollback Note:** Android blocks in-place installs when the target `versionCode` is lower than the installed `versionCode` (`INSTALL_FAILED_VERSION_DOWNGRADE`). Selecting an older version updates the server/manifest rollback target; to roll back phones already on a newer build without uninstalling, publish a hotfix with a higher `versionCode` containing the reverted code.
