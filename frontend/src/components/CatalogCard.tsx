import { ExternalLink, Plus, Sparkles, Star } from "lucide-react";
import type { AnimeRecord, CatalogItem } from "../types/media";

interface CatalogCardProps {
  item: CatalogItem;
  existingRecords: AnimeRecord[];
  onAddFromCatalog: (item: CatalogItem) => void;
  onEnrichRow: (rowNumber: number, expectedName: string, externalId: string) => Promise<void>;
}

export function CatalogCard({
  item,
  existingRecords,
  onAddFromCatalog,
  onEnrichRow,
}: CatalogCardProps) {
  const exactMatch = existingRecords.find(
    (r) => r.name.trim().toLowerCase() === item.title.trim().toLowerCase()
  );

  return (
    <article className="flex gap-3 rounded-2xl border border-slate-800/90 bg-[#111827]/95 p-3">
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
            <h3 className="line-clamp-1 text-sm font-semibold text-slate-100">
              {item.title}
            </h3>
            {item.rating !== null && (
              <span className="flex shrink-0 items-center gap-0.5 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                <Star className="h-2.5 w-2.5 fill-amber-300" />
                {item.rating.toFixed(1)}
              </span>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
            {item.release_year && <span>{item.release_year}</span>}
            {item.episode_count !== null && <span>• {item.episode_count} eps</span>}
            {item.genres.slice(0, 3).map((g) => (
              <span key={g} className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                {g}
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
          <div className="flex items-center gap-2">
            {exactMatch ? (
              <button
                type="button"
                onClick={() =>
                  onEnrichRow(exactMatch.row_number, exactMatch.name, item.external_id)
                }
                className="flex items-center gap-1 rounded-xl bg-indigo-500/20 px-3 py-1.5 text-xs font-semibold text-indigo-300 ring-1 ring-indigo-500/40"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Enrich Row {exactMatch.row_number}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onAddFromCatalog(item)}
                className="flex items-center gap-1 rounded-xl bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-300 ring-1 ring-cyan-500/35 hover:bg-cyan-500/25"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add to Watchlist</span>
              </button>
            )}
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
}
