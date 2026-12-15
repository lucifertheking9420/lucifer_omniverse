# Lucifer Omniverse — Native Android App (Capacitor APK)

Installable **$0** Android APK shell (`com.lucifer.omniverse`) for **Lucifer Omniverse**, built automatically via GitHub Actions without needing Android Studio on your phone or laptop.

It connects directly to your existing **Google Apps Script `/exec` JSON API** (backed by your `Anime Watchlist` Google Sheet) and your token-locked **$0 Cloudflare Worker HLS Proxy**.

---

## 1. Download & Install the APK

### Option A — Download from GitHub Actions (No Local Build Needed)
1. Open your repository on GitHub → **Actions** → **Build Android APK**.
2. Click the latest green workflow run (or click **Run workflow** to trigger one manually).
3. Under **Artifacts**, download **`lucifer-omniverse-apk`**, unzip it, and transfer `lucifer-omniverse.apk` to your Android phone.
4. Tap `lucifer-omniverse.apk` on Android and allow installation from unknown sources if prompted.

### Option B — Install via USB (`adb`)
If you built locally or extracted `lucifer-omniverse.apk`:
```bash
adb install -r lucifer-omniverse.apk
```

---

## 2. Configure `MOBILE_API_KEY` in Google Apps Script

To protect your Apps Script JSON API bridge with a secret key:

1. Open your **Anime Watchlist** Google Sheet → **Extensions → Apps Script**.
2. Either:
   - Run `setMobileApiKey('your-strong-random-secret')` once from the Apps Script editor, **or**
   - Go to **Project Settings (⚙) → Script Properties → Add script property**:
     - **Property:** `MOBILE_API_KEY`
     - **Value:** your strong secret key (no spaces).
   - To remove the key later, run `clearMobileApiKey()` or delete `MOBILE_API_KEY` in Script Properties.
3. Make sure your Apps Script Web App deployment (**Deploy → Manage deployments**) is set to:
   - **Execute as:** `Me`
   - **Who has access:** `Anyone` *(required so the native Android app can reach `/exec` outside a Google browser session; your `MOBILE_API_KEY` protects JSON API calls with HTTP/JSON `401`/`403`)*.

---

## 3. Connect the Android App (`⚙ Settings`)

1. Open **Lucifer Omniverse** on your Android phone.
2. Tap the **⚙** button in the top-right header (or **⚙ Connection Settings** on first launch).
3. Under **Apps Script Backend (/exec)**:
   - **Apps Script Web App URL (/exec):** paste your `https://script.google.com/macros/s/.../exec` URL.
   - **Mobile API Key (MOBILE_API_KEY):** paste the same `MOBILE_API_KEY` secret you saved in Script Properties.
4. Tap **Test Connection** to verify sheet access & API key authentication.
5. Tap **Save Connection**. Your watchlist, `Continue Watching`, Search Overlay, Detail Popup, `hls.js` Watch Player, and Cloudflare Worker HLS proxy settings sync automatically.

---

## 4. Native Android Features

- **YouTube-Style Landscape Fullscreen:** Tapping Fullscreen in the Watch Player locks orientation to `landscape` (`@capacitor/screen-orientation`) and hides the Android status bar (`@capacitor/status-bar`), cleanly rotating the video edge-to-edge. Exiting fullscreen unlocks orientation and restores the status bar.
- **Hardware / Gesture Back Navigation (`@capacitor/app`):** Pressing Back exits Fullscreen first, then Watch Player, then Settings/Modals, then Detail Popup, then Search Overlay, then returns to Home before exiting the app.
- **Native HTTP (`CapacitorHttp`):** Bypasses WebView CORS restrictions when calling Google Apps Script `/exec` and follows 302 redirects cleanly.

---

## 5. Local Development & Sync

```bash
cd mobile
npm ci
npm run sync          # Rebuilds mobile/www/index.html from apps_script/Index.html + syncs Android
npm test              # Runs mobile bridge & native UX unit tests
cd android && ./gradlew assembleDebug
```
