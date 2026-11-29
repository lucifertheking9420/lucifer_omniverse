# Lucifer Omniverse (`lucifer_omniverse`)

A production-grade, modular, mobile-first personal media tracking application built with **FastAPI (Python)**, **Google Sheets API**, and a dark executive **React + Vite + Tailwind CSS Progressive Web App (PWA)**.

Designed for instant mobile daily use today and effortless wrapping into Android/iOS apps (via **Capacitor** or **TWA**) or public multi-user publishing later.

---

## Architecture Highlights

- **Omniverse Modular Registry (`MediaDomainRegistry` & `MediaTrackerService`):**
  - `anime` is active as Module 1 (`GoogleSheetsAnimeRepository` + `KitsuCatalogProvider`).
  - `movies` is registered as Module 2 (`TMDBCatalogProvider` scaffold) so new domains (Movies, TV Series, Books) plug in without rewriting auth, caching, routing, or UI shell.
- **Strict Spreadsheet Brain Protection (`Anime Watchlist`):**
  - Target Spreadsheet ID: `1TB4LZfmLRSVJ_1MpeJZbEUA4av7N2O8Bdx2ZaoVJ1y4`
  - Read-only KPI cells: `A5`, `B5`, `D5`, `F5`, `H5`, `J5`
  - Header Row: `8` | Active Record Rows: `9–77` (`9–58` primary, `59–77` reserved)
  - Strictly protected formula columns: **`Col B`** (`=MAP`/`=IMAGE`/`REGEXMATCH`), **`Col F`** (`=D9/E9`), **`Col G`** (`=SPARKLINE(...)`)
  - Cell-level `batch_update` for `PATCH` (only modified writable cells), `batch_clear` on writable ranges for `DELETE`, optimistic row verification (`rowNumber + expectedName`), and automatic `F/G` relative formula copying on reserved rows `59–77`.
- **Future-Publish Ready:**
  - Versioned `/api/v1` REST API, configurable CORS, optional `AUTH_ENABLED=true` middleware (`X-API-Key` and/or HS256 `Authorization: Bearer <jwt>`), and short-TTL bootstrap caching invalidated on every write.

---

## 1. Google Cloud Service Account Setup

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create or select a project (e.g., `lucifer-omniverse`).
2. Enable **Google Sheets API** (and optionally **Google Drive API**) under **APIs & Services → Library**.
3. Go to **IAM & Admin → Service Accounts → Create Service Account**:
   - Name: `omniverse-sheets-bot`
   - Click **Create and Continue** → **Done**.
4. Open the created service account → **Keys** tab → **Add Key → Create new key → JSON**.
   - Download the JSON file and store it safely **outside** the Git repository (e.g., `~/.config/lucifer_omniverse/service-account.json`).
5. Open the JSON file and copy the `client_email` field (e.g. `omniverse-sheets-bot@your-project.iam.gserviceaccount.com`).

---

## 2. Share Your Google Sheet with the Service Account

1. Open your Google Spreadsheet:
   `https://docs.google.com/spreadsheets/d/1TB4LZfmLRSVJ_1MpeJZbEUA4av7N2O8Bdx2ZaoVJ1y4`
2. Click **Share** (top-right).
3. Paste the service account's `client_email`, set permission to **Editor**, uncheck "Notify people", and click **Share**.

---

## 3. Configure Environment Variables

Copy `.env.example` to `.env` in the repository root:

```bash
cp .env.example .env
```

Set **either** the file path **or** base64-encoded JSON in `.env`:

```env
GOOGLE_SPREADSHEET_ID=1TB4LZfmLRSVJ_1MpeJZbEUA4av7N2O8Bdx2ZaoVJ1y4
ANIME_SHEET_TAB=Anime Watchlist
GOOGLE_APPLICATION_CREDENTIALS=/home/lucifer/.config/lucifer_omniverse/service-account.json
# Or for container/cloud deploys:
# GOOGLE_SERVICE_ACCOUNT_BASE64=<base64 of service-account.json>
```

---

## 4. Local Execution

### Backend (`FastAPI`)

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

- Interactive Swagger Docs: `http://localhost:8000/docs`
- Diagnostics Endpoint: `http://localhost:8000/api/v1/health`

### Frontend (`React + Vite PWA`)

```bash
cd frontend
npm install
npm run dev
```

- Open `http://localhost:5173` on desktop or `http://<YOUR_LAN_IP>:5173` on your phone to install as a PWA (**Add to Home Screen**).

### Run Tests & Production Build

```bash
# Backend unit & API integration tests
cd backend && .venv/bin/pytest -v

# Frontend TypeScript check & production PWA build
cd frontend && npm run build
```

---

## 5. API Endpoints (`/api/v1`)

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/v1/health` | Sheet connection, KPI validity, `B9` & `F/G` formula health, row capacity |
| `GET` | `/api/v1/domains` | Registered Omniverse domains (`anime`, `movies`) |
| `GET` | `/api/v1/anime/bootstrap` | Cached KPI summary (`A5:J5`) + records (`rows 9–77`) + capacity |
| `POST` | `/api/v1/anime` | Safe add (reserved `59–77` priority, `F/G` formula copy, duplicate check) |
| `PATCH` | `/api/v1/anime/{row_number}` | Cell-level partial update + `+1 Ep` (`episode_delta`) with `expected_name` lock |
| `DELETE` | `/api/v1/anime/{row_number}` | Safe clear of writable cells (`A, C:E, H:P`) with `expected_name` lock |
| `GET` | `/api/v1/catalog/search?q=...` | Unified catalog search (`kitsu` for anime, `tmdb` stub for movies) |
| `POST` | `/api/v1/anime/{row_number}/enrich` | Auto-fills empty `M:P` metadata from Kitsu without touching user notes/progress |

---

## 6. Push to GitHub

```bash
cd /home/lucifer/lucifer_omniverse
git status
git add .
git commit -m "feat: initialize lucifer_omniverse full-stack PWA and Google Sheets backend"
git branch -M main
git remote add origin https://github.com/<YOUR_USERNAME>/lucifer_omniverse.git
git push -u origin main
```

> **Security check before pushing:** Ensure `git status` never includes `.env` or any `service-account*.json` file.
