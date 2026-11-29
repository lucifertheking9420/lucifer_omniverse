import { useMemo, useState } from "react";
import { Layers, Search, X } from "lucide-react";
import { AnimeCard } from "../components/AnimeCard";
import { UniversalCatalogSection } from "../components/UniversalCatalogSection";
import { useUniversalSearch } from "../hooks/useUniversalSearch";
import {
  ANIME_STATUSES,
  type AnimeRecord,
  type AnimeStatus,
  type CatalogItem,
} from "../types/media";
import type { QuickAddStatus } from "../utils/quickAdd";

interface WatchlistPageProps {
  records: AnimeRecord[];
  initialStatusFilter?: AnimeStatus | "All";
  searchQuery?: string;
  onSearchQueryChange?: (q: string) => void;
  updatingRows: Record<number, boolean>;
  enrichingRows: Record<number, boolean>;
  addingCatalogKey: string | null;
  onIncrementEpisode: (record: AnimeRecord) => void;
  onEdit: (record: AnimeRecord) => void;
  onEnrich: (record: AnimeRecord) => void;
  onQuickAddCatalogItem: (item: CatalogItem, status: QuickAddStatus) => Promise<void>;
}

type SortKey = "row" | "progress" | "rating" | "name";

export function WatchlistPage({
  records,
  initialStatusFilter = "All",
  searchQuery,
  onSearchQueryChange,
  updatingRows,
  enrichingRows,
  addingCatalogKey,
  onIncrementEpisode,
  onEdit,
  onEnrich,
  onQuickAddCatalogItem,
}: WatchlistPageProps) {
  const [localSearch, setLocalSearch] = useState("");
  const search = searchQuery !== undefined ? searchQuery : localSearch;
  const setSearch = onSearchQueryChange ?? setLocalSearch;
  const [statusFilter, setStatusFilter] = useState<AnimeStatus | "All">(initialStatusFilter);
  const [groupByFranchise, setGroupByFranchise] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>("row");
  const universal = useUniversalSearch(search, records);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = records.filter((r) => {
      if (statusFilter !== "All" && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.genre.toLowerCase().includes(q) ||
        r.platform.toLowerCase().includes(q) ||
        r.franchise.toLowerCase().includes(q) ||
        r.notes.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === "progress") return b.progress_percent - a.progress_percent;
      if (sortBy === "rating") return (b.rating ?? -1) - (a.rating ?? -1);
      if (sortBy === "name") return a.name.localeCompare(b.name);
      return a.row_number - b.row_number;
    });
  }, [records, search, statusFilter, sortBy]);

  const grouped = useMemo(() => {
    if (!groupByFranchise) return null;
    const buckets: Record<string, AnimeRecord[]> = {};
    for (const r of filtered) {
      const key = r.franchise.trim() || "Standalone / Unassigned";
      if (!buckets[key]) buckets[key] = [];
      buckets[key].push(r);
    }
    return Object.entries(buckets).sort(([a], [b]) => a.localeCompare(b));
  }, [filtered, groupByFranchise]);

  return (
    <div className="space-y-4">
      {/* Search + Sort + Franchise Toggle */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search watchlist or discover new anime on Kitsu..."
            className="w-full rounded-2xl border border-slate-800 bg-[#111827] py-2.5 pl-9 pr-8 text-sm text-slate-100 placeholder:text-slate-500 outline-none focus:border-cyan-500/60"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setGroupByFranchise((v) => !v)}
            className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
              groupByFranchise
                ? "border-cyan-500/50 bg-cyan-500/15 text-cyan-300"
                : "border-slate-800 bg-[#111827] text-slate-300 hover:border-slate-700"
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>Franchises</span>
          </button>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="rounded-xl border border-slate-800 bg-[#111827] px-3 py-2 text-xs font-semibold text-slate-300 outline-none focus:border-cyan-500"
          >
            <option value="row">Sort: Sheet Row</option>
            <option value="progress">Sort: Progress %</option>
            <option value="rating">Sort: Rating</option>
            <option value="name">Sort: Title A–Z</option>
          </select>
        </div>
      </div>

      {/* Status Filter Pills */}
      <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1">
        {(["All", ...ANIME_STATUSES] as const).map((st) => {
          const active = statusFilter === st;
          const count =
            st === "All"
              ? records.length
              : records.filter((r) => r.status === st).length;
          return (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                active
                  ? "border-cyan-400/50 bg-cyan-500/15 text-cyan-300"
                  : "border-slate-800 bg-slate-900/70 text-slate-400 hover:text-slate-200"
              }`}
            >
              {st} <span className="ml-1 opacity-70 tabular-nums">{count}</span>
            </button>
          );
        })}
      </div>

      {/* Section A: Watchlist Matches */}
      {universal.trimmedQuery && (
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-300">
            In Your Watchlist ({filtered.length})
          </h3>
          <button
            type="button"
            onClick={() => setSearch("")}
            className="text-xs font-semibold text-slate-400 hover:text-slate-200"
          >
            Clear search
          </button>
        </div>
      )}

      {/* Results */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center text-xs text-slate-400">
          {universal.trimmedQuery
            ? `No matching entries in your watchlist for "${universal.trimmedQuery}".`
            : "No matching anime entries found."}
        </div>
      ) : grouped ? (
        <div className="space-y-5">
          {grouped.map(([franchiseName, groupRecords]) => (
            <section key={franchiseName} className="space-y-2.5">
              <div className="flex items-center justify-between border-b border-slate-800/80 pb-1.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-300">
                  {franchiseName}
                </h3>
                <span className="text-[11px] font-semibold text-slate-400 tabular-nums">
                  {groupRecords.length} {groupRecords.length === 1 ? "season" : "seasons"}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {groupRecords.map((record) => (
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
            </section>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filtered.map((record) => (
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

      {/* Section B: Global Kitsu Catalogue Matches */}
      {universal.trimmedQuery && (
        <div className="pt-2">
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
    </div>
  );
}
