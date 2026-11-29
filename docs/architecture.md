# lucifer_omniverse Architecture

## 1. Omniverse Modular Design

`lucifer_omniverse` separates **media tracking orchestration**, **storage adapters**, and **external metadata catalog providers** so new media domains (e.g., `movies`, `tv`, `books`) plug in without rewriting routing, auth, caching, or the core frontend shell.

```
API Routers (/api/v1/anime, /api/v1/catalog, /api/v1/domains, /api/v1/health)
        │
        ▼
MediaDomainRegistry & MediaTrackerService (Domain-agnostic orchestration + TTL cache + lock)
        ├── MediaRepository (ABC)
        │      ├── GoogleSheetsAnimeRepository (Target: "Anime Watchlist", rows 9–77)
        │      └── [Future] MoviesRepository / PostgresRepository
        └── MediaCatalogProvider (ABC)
               ├── KitsuCatalogProvider (Active for "anime")
               ├── TMDBCatalogProvider (Stub for "movies")
               └── MALCatalogProvider (Scaffold for "anime" fallback)
```

## 2. Spreadsheet Brain & Safety Guarantees (`Anime Watchlist`)

- **Read-Only KPI Cells:** `A5`, `B5`, `D5`, `F5`, `H5`, `J5`
- **Header Row:** `8`
- **Active Rows:** `9–77` (`9–58` primary, `59–77` reserved)
- **Protected Columns (NEVER overwritten by record writes or clears):**
  - `Col B`: `=MAP(...)` / `=IMAGE(...)` poster array formula starting at `B9`
  - `Col F`: `=D9/E9` progress percentage formula
  - `Col G`: `=SPARKLINE(...)` progress bar formula
- **Optimistic Row Verification:** `PATCH` and `DELETE` require `expected_name` matching Column A (`9..77`). Mismatches return `409 Conflict`.
- **Cell-Level Updates Only:** `PATCH` sends individual A1 cell ranges via `batch_update` solely for modified writable columns (`A, C, D, E, H, I, J, K, L, M:P`).
- **Safe Add:** Checks duplicates across `A9:A77`, selects first empty slot prioritizing `59–77` before `9–58`, translates & restores blank `F`/`G` formulas from `F9:G9`, then writes writable cells.
- **Safe Delete:** Uses `batch_clear` on writable ranges (`A{r}`, `C{r}:E{r}`, `H{r}:P{r}`) without deleting rows or clearing `B, F, G`.
