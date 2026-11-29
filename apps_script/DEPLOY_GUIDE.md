# Standalone Deployment Guide — Google Apps Script + $0 Cloudflare Worker Proxy

Follow these steps once to watch anime ad-free directly from your Google Apps Script `/exec` link with your laptop turned off.

---

## Step 1: Deploy the Token-Locked `$0` Cloudflare Worker HLS Proxy

The Worker requires **no KV, R2, or D1** (stateless, fits inside Cloudflare's free 100,000 requests/day tier) and is locked by a secret `PROXY_TOKEN` so strangers cannot use your quota.

### Option A — Via Wrangler CLI (Recommended)
```bash
cd cloudflare_worker
npx wrangler login
npx wrangler deploy
# Generate a strong random secret and store it in Cloudflare Secrets:
openssl rand -hex 24
npx wrangler secret put PROXY_TOKEN
```
Copy your deployed Worker URL (for example: `https://omniverse-hls-proxy.<your-subdomain>.workers.dev`).

### Option B — Via Cloudflare Dashboard (No CLI)
1. Open [Cloudflare Workers & Pages](https://dash.cloudflare.com/) → **Create** → **Create Worker** → name it `omniverse-hls-proxy` → **Deploy**.
2. Click **Edit code**, replace the contents with [`cloudflare_worker/proxy.js`](../cloudflare_worker/proxy.js), and click **Deploy**.
3. Go to **Settings → Variables and Secrets → Add**:
   - **Type:** `Secret`
   - **Variable name:** `PROXY_TOKEN`
   - **Value:** paste a long random secret string (e.g. 32+ characters).
4. Click **Save and deploy**.

---

## Step 2: Update Your Bound Google Apps Script Project

1. Open your Google Sheet (`Anime Watchlist`), then open **Extensions → Apps Script**.
2. Open `Code.gs`, select all, and paste the full contents of [`apps_script/Code.gs`](Code.gs).
3. Open `Index.html` (or click **+ → HTML** and name it `Index`), select all, and paste the full contents of [`apps_script/Index.html`](Index.html).
4. Click **Save** (`Ctrl+S`).
5. Click **Deploy → Manage deployments → Edit (pencil icon) → Version: New version → Deploy**.
   - Make sure **Execute as:** `Me` and **Who has access:** `Anyone` (or `Only myself` if only you use `/exec` directly).
6. Open your `/exec` URL in your desktop or mobile browser.

---

## Step 3: Connect the Proxy Inside the Web App (No Code Edits Needed)

1. Tap the **⚙** button in the top-right header (or **⚙ Proxy** inside the Watch Player).
2. Paste your **Cloudflare Worker URL** (`https://omniverse-hls-proxy...workers.dev`).
3. Paste your **`PROXY_TOKEN`** secret.
4. Tap **Test Proxy** to confirm:
   - Unauthenticated requests return `403 Forbidden`.
   - Authenticated requests return `200 OK` with CORS enabled.
5. Tap **Save**. Your settings are saved securely in `PropertiesService.getScriptProperties()` (`WATCH_PROXY_URL` and `WATCH_PROXY_TOKEN`).

---

## Playback Modes

- **Mode A (Ad-Free HLS):** When both `WATCH_PROXY_URL` and `WATCH_PROXY_TOKEN` are saved, `.m3u8` playlists and `.vtt` subtitles route through your token-locked Worker into `hls.js` + custom `<video>` controls (double-tap `-10s`/`+10s`, `Space` play/pause, `SUB`/`DUB` timestamp preservation, `CC`, Fullscreen, and `✓ Mark Ep Watched (+1 Ep)`).
- **Mode B (Sandboxed Iframe Fallback):** If no proxy is configured or a server is embed-only, the player automatically loads a strictly sandboxed `<iframe>` (`Popup Block: ON`, blocking popups and top-level redirects) with 8-second auto-failover across Server 1, Server 2, and Server 3.
