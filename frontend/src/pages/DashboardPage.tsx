import { useMemo, useState } from "react";
import { Bookmark, Flame, Layers, Search, Sparkles, Tv, X } from "lucide-react";
import { AnimeCard } from "../components/AnimeCard";
import { KpiStrip } from "../components/KpiStrip";
import { UniversalCatalogSection } from "../components/UniversalCatalogSection";
import { useUniversalSearch } from "../hooks/useUniversalSearch";
import {
  ANIME_STATUSES,
  type AnimeBootstrapResponse,
  type AnimeRecord,
  type CatalogItem,
} from "../types/media";
import type { QuickAddStatus } from "../utils/quickAdd";
import { STATUS_STYLES } from "../utils/status";

interface DashboardPageProps {
  data: AnimeBootstrapResponse;
  searchQuery?: string;
  onSearchQueryChange?: (q: string) => void;
  updatingRows: Record<number, boolean>;
  enrichingRows: Record<number, boolean>;
  addingCatalogKey: string | null;
  onIncrementEpisode: (record: AnimeRecord) => void;
  onEdit: (record: AnimeRecord) => void;
  onEnrich: (record: AnimeRecord) => void;
  onQuickAddCatalogItem: (item: CatalogItem, status: QuickAddStatus) => Promise<void>;
  onOpenWatchlistOngoing: () => void;
}

export function DashboardPage({
  data,
  searchQuery,
  onSearchQueryChange,
  updatingRows,
  enrichingRows,
  addingCatalogKey,
  onIncrementEpisode,
  onEdit,
  onEnrich,
  onQuickAddCatalogItem,
  onOpenWatchlistOngoing,
}: DashboardPageProps) {
  const [localHeroQuery, setLocalHeroQuery] = useState("");
  const heroQuery = searchQuery !== undefined ? searchQuery : localHeroQuery;
  const setHeroQuery = onSearchQueryChange ?? setLocalHeroQuery;
  const universal = useUniversalSearch(heroQuery, data.records);

  const ongoing = useMemo(
    () => data.records.filter((r) => r.status === "Ongoing"),
    [data.records]
  );
  const watchLater = useMemo(
    () => data.records.filter((r) => r.status === "Plan to Watch"),
    [data.records]
  );

  const searchMatches = useMemo(() => {
    const q = heroQuery.trim().toLowerCase();
    if (!q) return [];
    return data.records.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.genre.toLowerCase().includes(q) ||
        r.platform.toLowerCase().includes(q) ||
        r.franchise.toLowerCase().includes(q) ||
        r.notes.toLowerCase().includes(q)
    );
  }, [data.records, heroQuery]);

  const totalRecords = data.records.length || 1;
  const statusCounts = ANIME_STATUSES.map((status) => ({
    status,
    count: data.records.filter((r) => r.status === status).length,
  }));

  const platformCounts = Object.entries(
    data.records.reduce<Record<string, number>>((acc, r) => {
      const key = r.platform.trim() || "Unspecified";
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {})
  )
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

  const capacityPct = Math.round(
    (data.capacity.used_slots / Math.max(1, data.capacity.total_slots)) * 100
  );

  return (
    <div className="space-y-5">
      {/* Executive Hero + Live Search */}
      <section className="relative overflow-hidden rounded-3xl border border-slate-800/90 bg-gradient-to-br from-[#111827] via-[#0f172a] to-[#0b0f17] p-5 shadow-xl">
        <div className="pointer-events-none absolute -right-14 -top-14 h-44 w-44 rounded-full bg-cyan-500/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-16 left-1/3 h-40 w-40 rounded-full bg-indigo-500/10 blur-3xl" />

        <div className="relative flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-[10px] font-bold uppercase tracking-widest text-cyan-300">
              <Sparkles className="h-3 w-3" />
              <span>ANIME TRACKER — YOUR PERSONAL ANIME UNIVERSE</span>
            </div>
            <h2 className="mt-2.5 text-2xl font-extrabold tracking-tight text-slate-50 sm:text-3xl">
              Every story. One place.
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Live-synced with Google Sheets &amp; Kitsu metadata • Formula-protected rows 9–77
            </p>
          </div>

          <div className="relative w-full md:max-w-sm">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={heroQuery}
              onChange={(e) => setHeroQuery(e.target.value)}
              placeholder="Search your sheet or any anime on Kitsu..."
              className="w-full rounded-2xl border border-slate-700/80 bg-slate-950/80 py-2.5 pl-10 pr-9 text-sm text-slate-100 placeholder:text-slate-500 outline-none focus:border-cyan-400/70"
            />
            {heroQuery && (
              <button
                type="button"
                onClick={() => setHeroQuery("")}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Universal Search Results (Section A: Sheet Watchlist + Section B: Global Kitsu) */}
      {universal.trimmedQuery && (
        <div className="space-y-5">
          <section className="space-y-3" aria-label="In your watchlist">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-300">
                In Your Watchlist ({searchMatches.length})
              </h3>
              <button
                type="button"
                onClick={() => setHeroQuery("")}
                className="text-xs font-semibold text-slate-400 hover:text-slate-200"
              >
                Clear search
              </button>
            </div>
            {searchMatches.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-5 text-center text-xs text-slate-400">
                Not in your Anime Watchlist yet for &ldquo;{universal.trimmedQuery}&rdquo;.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {searchMatches.map((record) => (
                  <AnimeCard
                    key={record.row_number}
                    record={record}
                    isUpdating={Boolean(updatingRows[record.row_number])}
                    isEnriching={Boolean(enrichingRows[record.row_number])}
                    onIncrementEpisode={onIncrementEpisode}
                    onEdit={onEdit}
                    onEnrich={onEnrich}
                  />
                ))}
              </div>
            )}
          </section>

          <UniversalCatalogSection
            query={universal.trimmedQuery}
            hasMinCatalogQuery={universal.hasMinCatalogQuery}
            results={universal.catalogResults}
            loading={universal.catalogLoading}
            error={universal.catalogError}
            addingKey={addingCatalogKey}
            onQuickAdd={onQuickAddCatalogItem}
          />
        </div>
      )}

      {/* KPI Summary Cards */}
      <KpiStrip kpis={data.kpis} />

      {/* Continue Watching */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Flame className="h-4 w-4 text-cyan-400" />
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200">
              Continue watching ({ongoing.length})
            </h2>
          </div>
          {ongoing.length > 0 && (
            <button
              type="button"
              onClick={onOpenWatchlistOngoing}
              className="text-xs font-semibold text-cyan-300 hover:text-cyan-200"
            >
              View all →
            </button>
          )}
        </div>

        {ongoing.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-6 text-center text-xs text-slate-400">
            No ongoing anime right now. Tap <strong>+</strong> to start tracking a series.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {ongoing.slice(0, 4).map((record) => (
              <AnimeCard
                key={record.row_number}
                record={record}
                isUpdating={Boolean(updatingRows[record.row_number])}
                isEnriching={Boolean(enrichingRows[record.row_number])}
                onIncrementEpisode={onIncrementEpisode}
                onEdit={onEdit}
                onEnrich={onEnrich}
              />
            ))}
          </div>
        )}
      </section>

      {/* Watch Later */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bookmark className="h-4 w-4 text-indigo-400" />
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200">
              Watch later ({watchLater.length})
            </h2>
          </div>
        </div>

        {watchLater.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-5 text-center text-xs text-slate-400">
            Your Plan to Watch queue is empty. Use <strong>Discover</strong> to queue upcoming series.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {watchLater.slice(0, 4).map((record) => (
              <AnimeCard
                key={record.row_number}
                record={record}
                isUpdating={Boolean(updatingRows[record.row_number])}
                isEnriching={Boolean(enrichingRows[record.row_number])}
                onIncrementEpisode={onIncrementEpisode}
                onEdit={onEdit}
                onEnrich={onEnrich}
              />
            ))}
          </div>
        )}
      </section>

      {/* Executive Breakdown Panels */}
      <section className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {/* Status Mix */}
        <div className="rounded-2xl border border-slate-800/90 bg-[#111827]/90 p-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
            Status Distribution
          </h3>
          <div className="mt-3 space-y-2.5">
            {statusCounts.map(({ status, count }) => {
              const pct = Math.round((count / totalRecords) * 100);
              const style = STATUS_STYLES[status];
              return (
                <div key={status}>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5 text-slate-300">
                      <span className={`h-2 w-2 rounded-full ${style.dot}`} />
                      {status}
                    </span>
                    <span className="font-semibold text-slate-400 tabular-nums">
                      {count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full rounded-full ${style.bar}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Platform Mix */}
        <div className="rounded-2xl border border-slate-800/90 bg-[#111827]/90 p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Top Platforms
            </h3>
            <Tv className="h-3.5 w-3.5 text-slate-500" />
          </div>
          <div className="mt-3 space-y-2">
            {platformCounts.length === 0 ? (
              <p className="text-xs text-slate-500">No platform metadata yet.</p>
            ) : (
              platformCounts.map(([plat, count]) => (
                <div
                  key={plat}
                  className="flex items-center justify-between rounded-xl border border-slate-800/70 bg-slate-900/60 px-3 py-2 text-xs"
                >
                  <span className="font-medium text-slate-200">{plat}</span>
                  <span className="rounded-md bg-slate-800 px-2 py-0.5 font-semibold text-cyan-300 tabular-nums">
                    {count}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Spreadsheet Capacity */}
        <div className="rounded-2xl border border-slate-800/90 bg-[#111827]/90 p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Sheet Row Capacity
            </h3>
            <Layers className="h-3.5 w-3.5 text-slate-500" />
          </div>
          <div className="mt-3">
            <div className="flex items-baseline justify-between">
              <span className="text-2xl font-bold text-slate-100 tabular-nums">
                {data.capacity.used_slots} / {data.capacity.total_slots}
              </span>
              <span className="text-xs font-semibold text-emerald-300 tabular-nums">
                {data.capacity.remaining_slots} free
              </span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-indigo-500"
                style={{ width: `${capacityPct}%` }}
              />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-2">
                <div className="text-slate-400">Primary (9–58)</div>
                <div className="mt-0.5 font-bold text-slate-200 tabular-nums">
                  {data.capacity.primary_used} used • {data.capacity.primary_remaining} free
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-2">
                <div className="text-slate-400">Reserved (59–77)</div>
                <div className="mt-0.5 font-bold text-cyan-300 tabular-nums">
                  {data.capacity.reserved_used} used • {data.capacity.reserved_remaining} free
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
