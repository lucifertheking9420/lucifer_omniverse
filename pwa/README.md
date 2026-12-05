# Lucifer Omniverse — Standalone PWA Wrapper (GitHub Pages)

Host this `pwa/` folder for **$0** on GitHub Pages (`https://lucifertheking9420.github.io/lucifer_omniverse/pwa/`) so you can install **Lucifer Omniverse** to your phone's Home Screen with a custom **Asta (Black Clover)** icon and standalone fullscreen window.

---

## 1. Add Your Asta Icon (`192x192` & `512x512`)

1. Save your chosen Asta image as `pwa/icons/asta-source.png` (or `.jpg`).
2. Run the icon generator script from the repo root:
   ```bash
   python3 scripts/build_pwa_icons.py
   ```
   *(Optional: pass `--maskable-padding 0.08` if your portrait needs extra safe-zone margin for circular/adaptive Android icons.)*
3. Commit and push `pwa/icons/asta-192.png` and `pwa/icons/asta-512.png` to `main`.

> **Tip:** `apps_script/Code.gs` also reads `APP_ICON_URL` (`https://raw.githubusercontent.com/lucifertheking9420/lucifer_omniverse/main/pwa/icons/asta-192.png`), so updating `asta-192.png` updates both the PWA icon and the direct `script.google.com` favicon!

---

## 2. Enable GitHub Pages

1. On GitHub, open **Settings → Pages**.
2. Set **Source** to **Deploy from a branch**, select **`main`** and **`/ (root)`**, then click **Save**.
3. Wait ~1 minute, then open:
   ```
   https://lucifertheking9420.github.io/lucifer_omniverse/pwa/
   ```

---

## 3. Connect Your Apps Script `/exec` URL

- On first launch, paste your Google Apps Script Web App `/exec` URL (`https://script.google.com/macros/s/.../exec`), or pass `?exec=YOUR_EXEC_URL` once, or hardcode `DEFAULT_EXEC_URL` in [`pwa/index.html`](index.html).
- Tap **Add to Home Screen** (Android Chrome: **Install app**; iOS Safari: **Share → Add to Home Screen**).
- If Google login is blocked by third-party cookie settings inside the iframe, tap **Open /exec ↗** in the bottom-right pill to sign in directly.
