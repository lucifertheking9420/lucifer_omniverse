# Lucifer Omniverse (`lucifer_omniverse`)

A modular, mobile-first personal media tracking application where **Python (FastAPI + Jinja2)** owns the UI/UX and connects directly to your **Google Apps Script Web App (`/exec` URL)** to read and update your **Google Sheet (`Anime Watchlist`)** — with **no external Render/Vercel hosting or service-account JSON required**.

---

## Architecture & Sheet Safety Guarantees

- **Python-Owned UI/UX (`backend/app/web/`, `templates/`, `static/`):**
  - FastAPI serves the dark mobile-first Anime Tracker UI at `/` (KPI summary cards, live search + Kitsu universal discovery, one-tap `+1 Ep`, add/edit/delete/enrich modals, mobile edge-swipe back, and sync activity indicators).
  - Every UI click routes through `AppsScriptGateway` (handling Apps Script's HTTP `302` redirects, non-JSON login/HTML error diagnostics, and short-lived TTL caching invalidated on writes).
- **Omniverse Modular Registry (`MediaDomainRegistry` & `MediaTrackerService`):**
  - `anime` is active as Module 1 (`AppsScriptAnimeRepository` + `KitsuCatalogProvider`, with direct `GoogleSheetsAnimeRepository` fallback if needed).
  - `movies` is registered as Module 2 (`TMDBCatalogProvider` scaffold) so new domains plug in without rewriting auth, caching, routing, or the core UI shell.
- **Strict Spreadsheet Brain Protection (`Anime Watchlist`):**
  - Target Spreadsheet ID: `1TB4LZfmLRSVJ_1MpeJZbEUA4av7N2O8Bdx2ZaoVJ1y4`
  - Read-only KPI cells: `A5`, `B5`, `D5`, `F5`, `H5`, `J5`
  - Header Row: `8` | Record Rows: `9–77` (`9–58` primary, `59–77` reserved)
  - Writable columns: `A, C, D, E, H, I, J, K, L` and catalogue metadata `M:P`
  - Strictly protected formula columns: **`Col B`** (`MAP`/`IMAGE`), **`Col F`** (`D/E`), **`Col G`** (`SPARKLINE`) — never overwritten on edits or deletes (only blank `F`/`G` cells in reserved rows `59–77` are initialized from Row 9's template when adding a new entry).
  - Optimistic row verification (`rowNumber + expectedName`), duplicate title rejection, `0 <= currentEpisode <= totalEpisodes` (`totalEpisodes = 0` allowed only for `Plan to Watch`), and non-destructive deletes.

---

## 1. Google Apps Script JSON + HTML Bridge (`apps_script/Code.gs`)

1. Open your bound Google Apps Script project from your Google Sheet (**Extensions → Apps Script**).
2. Replace `Code.gs` with [apps_script/Code.gs](apps_script/Code.gs) — it preserves your existing `Index.html` browser tracker functions (`getAppBootstrapData`, `addAnime`, `updateAnime`, `deleteAnime`, etc.) and adds `doPost(e)` + dual-mode `doGet(e)` (`?mode=json&action=...`).
3. Click **Deploy → Manage deployments → Edit (pencil) → Version: New version → Deploy** (or **New deployment → Web app** with **Execute as: Me** and **Who has access: Anyone**) to keep your `/exec` link active.
4. Copy the `/exec` URL into `backend/.env` as `APPS_SCRIPT_WEB_APP_URL=https://script.google.com/macros/s/.../exec`.

---

## 2. Run Locally (Python FastAPI + Jinja2 UI)

```bash
cd backend
cp .env.example .env
# Set APPS_SCRIPT_WEB_APP_URL=https://script.google.com/macros/s/.../exec in backend/.env
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Open `http://127.0.0.1:8000/` in your browser (or your LAN IP on mobile).

### Verify Tests & Linting

```bash
cd backend
.venv/bin/ruff check .
.venv/bin/pytest
```

---

## 3. Git & GitHub Workflow (Safe Commits & Rollbacks)

`.gitignore` blocks `credentials.json`, `backend/credentials.json`, `.env`, and `backend/.env` so secrets are never pushed.

### Commit & Push to GitHub

```bash
cd /home/lucifer/lucifer_omniverse
git status                       # Verify NO credentials.json or .env appears!
git add .
git commit -m "chore: configure free Render and Vercel deployment"

# First-time repo creation via GitHub CLI:
gh repo create lucifer_omniverse --private --source=. --remote=origin --push

# Or push to an existing remote:
# git remote add origin https://github.com/<YOUR_USERNAME>/lucifer_omniverse.git
# git push -u origin main
```

### Rolling Back if Something Breaks

```bash
git log --oneline -n 10          # Inspect recent commits
git revert <commit-hash>         # Safely undo a bad commit without rewriting history
# Or inspect an older working state:
# git checkout <commit-hash>
```

---

## 4. Deploy Backend on Render (100% Free Tier)

This repository includes [render.yaml](render.yaml) configured for a **Free Python Web Service** (`plan: free`, no paid add-ons or 30-day expiring databases).

1. Push your repository to GitHub.
2. In the [Render Dashboard](https://dashboard.render.com/), click **New + → Blueprint** (or **New Web Service**), connect your GitHub repo, and select `render.yaml` (or configure manually: **Root Directory:** `backend`, **Build Command:** `pip install -r requirements.txt`, **Start Command:** `uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}`, **Health Check Path:** `/api/v1/health`, **Plan:** `Free`).
3. Set these **Environment Variables** in Render (**Environment** tab):
   - `GOOGLE_SHEET_ID` = `1TB4LZfmLRSVJ_1MpeJZbEUA4av7N2O8Bdx2ZaoVJ1y4`
   - `ANIME_SHEET_TAB` = `Anime Watchlist`
   - `CORS_ORIGINS` = `http://localhost:5173,https://<your-vercel-app>.vercel.app`
   - `CORS_ORIGIN_REGEX` = `^https://.*\.vercel\.app$` *(allows Vercel preview URLs)*
   - **Service Account Secret (choose ONE):**
     - **Option A (Easiest):** Set `GOOGLE_SERVICE_ACCOUNT_JSON` and paste the entire contents of `credentials.json` as a secret environment variable.
     - **Option B (Secret File):** In Render **Secret Files**, create `/etc/secrets/credentials.json` with your JSON contents and set `GOOGLE_APPLICATION_CREDENTIALS=/etc/secrets/credentials.json`.
     - **Option C (Base64):** Set `GOOGLE_SERVICE_ACCOUNT_BASE64` to `base64 -w0 backend/credentials.json`.
4. Deploy and copy your live backend URL (e.g. `https://lucifer-omniverse-api.onrender.com`), then verify `https://lucifer-omniverse-api.onrender.com/api/v1/health` returns `"status": "healthy"`.

> [!NOTE]
> **Render Free Tier Sleep Behavior:** Render free web services spin down after **15 minutes of inactivity** and take roughly **~1 minute to wake** on the next request. Once awake, subsequent taps are fast.

---

## 5. Deploy Frontend PWA on Vercel (Hobby Plan — Free)

[frontend/vercel.json](frontend/vercel.json) is preconfigured for Vite SPA routing and PWA service worker caching.

1. In [Vercel](https://vercel.com/new), import your GitHub repository.
2. Set **Root Directory** to `frontend` (Framework Preset: **Vite**).
3. Add the **Environment Variable**:
   - `VITE_API_BASE_URL` = `https://lucifer-omniverse-api.onrender.com` *(your Render URL, no trailing slash)*
4. Click **Deploy**.
5. Once live, copy your `https://<your-app>.vercel.app` domain and confirm it is included in Render's `CORS_ORIGINS` (or matched by `CORS_ORIGIN_REGEX`).

### Install on Your Phone (Add to Home Screen)

- **Android (Chrome):** Open your Vercel URL → tap the **⋮ menu** → **Install app** / **Add to Home screen**.
- **iOS (Safari):** Open your Vercel URL → tap the **Share** icon → **Add to Home Screen**.

---

## 6. Verification Commands

```bash
# Backend lint & test suite
cd backend && .venv/bin/ruff check app tests && .venv/bin/pytest -v

# Frontend TypeScript check & production Vite build
cd frontend && npm run build
```
