import { BookmarkPlus, CheckCircle2, Compass, ExternalLink, Play, Star } from "lucide-react";
import type { CatalogItem } from "../types/media";
import type { QuickAddStatus } from "../utils/quickAdd";

interface UniversalCatalogSectionProps {
  query: string;
  hasMinCatalogQuery: boolean;
  results: CatalogItem[];
  loading: boolean;
  error: string | null;
  addingKey: string | null;
  onQuickAdd: (item: CatalogItem, status: QuickAddStatus) => Promise<void>;
}

export function UniversalCatalogSection({
  query,
  hasMinCatalogQuery,
  results,
  loading,
  error,
  addingKey,
  onQuickAdd,
}: UniversalCatalogSectionProps) {
  return (
    <section className="space-y-3" aria-label="Discover and add to tracker">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Compass className="h-4 w-4 text-indigo-400" />
          <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-300">
            Discover &amp; Add to Tracker ({hasMinCatalogQuery ? results.length : 0})
          </h3>
        </div>
        <span className="text-[11px] text-slate-500">Global Kitsu Catalogue</span>
      </div>

      {!hasMinCatalogQuery ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/35 px-4 py-3 text-xs text-slate-400">
          Type at least 2 characters to search Kitsu global anime catalogue.
        </div>
      ) : loading ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {Array.from({ length: 2 }).map((_, idx) => (
            <div
              key={idx}
              className="h-36 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60"
            />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-rose-500/35 bg-rose-950/40 p-3 text-xs text-rose-200">
          {error}
        </div>
      ) : results.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-5 text-center text-xs text-slate-400">
          No new Kitsu titles found for &ldquo;{query}&rdquo; (matching titles may already be in your watchlist).
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {results.map((item) => {
            const isItemBusy = addingKey?.startsWith(`${item.external_id}:`) ?? false;
            return (
              <article
                key={item.external_id}
                className="flex gap-3 rounded-2xl border border-slate-800/90 bg-[#111827]/95 p-3 transition hover:border-indigo-500/40"
              >
                <div className="h-32 w-22 shrink-0 overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
                  {item.poster_url ? (
                    <img
                      src={item.poster_url}
                      alt={item.title}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-xs text-slate-500">
                      No Art
                    </div>
                  )}
                </div>

                <div className="flex min-w-0 flex-1 flex-col justify-between">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="line-clamp-1 text-sm font-semibold text-slate-100">
                        {item.title}
                      </h4>
                      {item.rating !== null && (
                        <span className="flex shrink-0 items-center gap-0.5 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                          <Star className="h-2.5 w-2.5 fill-amber-300" />
                          {item.rating.toFixed(1)}
                        </span>
                      )}
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                      <span>{item.release_year ?? "TBA"}</span>
                      <span>
                        • {item.episode_count !== null ? `${item.episode_count} eps` : "? eps"}
                      </span>
                      {item.genres.slice(0, 3).map((genre) => (
                        <span
                          key={genre}
                          className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300"
                        >
                          {genre}
                        </span>
                      ))}
                    </div>

                    {item.synopsis && (
                      <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-slate-400">
                        {item.synopsis}
                      </p>
                    )}
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isItemBusy}
                        onClick={() => void onQuickAdd(item, "Ongoing")}
                        className="flex min-h-[32px] items-center gap-1 rounded-xl bg-cyan-500/15 px-2.5 py-1 text-[11px] font-semibold text-cyan-300 ring-1 ring-cyan-500/35 transition hover:bg-cyan-500/25 active:scale-95 disabled:opacity-50"
                      >
                        <Play className="h-3 w-3" />
                        <span>
                          {addingKey === `${item.external_id}:Ongoing`
                            ? "Adding..."
                            : "+ Watching"}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={isItemBusy}
                        onClick={() => void onQuickAdd(item, "Plan to Watch")}
                        className="flex min-h-[32px] items-center gap-1 rounded-xl bg-indigo-500/15 px-2.5 py-1 text-[11px] font-semibold text-indigo-300 ring-1 ring-indigo-500/35 transition hover:bg-indigo-500/25 active:scale-95 disabled:opacity-50"
                      >
                        <BookmarkPlus className="h-3 w-3" />
                        <span>
                          {addingKey === `${item.external_id}:Plan to Watch`
                            ? "Adding..."
                            : "Watch Later"}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={isItemBusy}
                        onClick={() => void onQuickAdd(item, "Completed")}
                        className="flex min-h-[32px] items-center gap-1 rounded-xl bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 ring-1 ring-emerald-500/35 transition hover:bg-emerald-500/25 active:scale-95 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3 w-3" />
                        <span>
                          {addingKey === `${item.external_id}:Completed`
                            ? "Adding..."
                            : "Already Watched"}
                        </span>
                      </button>
                    </div>

                    {item.source_url && (
                      <a
                        href={item.source_url}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-cyan-300"
                      >
                        <span>Kitsu</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
