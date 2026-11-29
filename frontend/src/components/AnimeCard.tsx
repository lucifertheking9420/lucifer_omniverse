import { Edit3, Plus, Sparkles, Star } from "lucide-react";
import type { AnimeRecord } from "../types/media";
import { getInitials, STATUS_STYLES } from "../utils/status";

interface AnimeCardProps {
  record: AnimeRecord;
  isUpdating: boolean;
  isEnriching: boolean;
  onIncrementEpisode: (record: AnimeRecord) => void;
  onEdit: (record: AnimeRecord) => void;
  onEnrich: (record: AnimeRecord) => void;
}

export function AnimeCard({
  record,
  isUpdating,
  isEnriching,
  onIncrementEpisode,
  onEdit,
  onEnrich,
}: AnimeCardProps) {
  const style = STATUS_STYLES[record.status];
  const canIncrement =
    !isUpdating &&
    (record.episodes_in_season === 0
      ? false
      : record.episode_watching_now < record.episodes_in_season);

  const needsEnrich =
    !record.catalogue_poster_url ||
    !record.catalogue_synopsis ||
    record.catalogue_release_year === null ||
    !record.catalogue_source_url;

  return (
    <article className="group flex gap-3 rounded-2xl border border-slate-800/90 bg-[#111827]/95 p-3 transition hover:border-slate-700">
      {/* Poster Thumbnail */}
      <div className="relative h-28 w-20 shrink-0 overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
        {record.resolved_poster_url ? (
          <img
            src={record.resolved_poster_url}
            alt={record.name}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-slate-800 to-slate-900 text-slate-400">
            <span className="text-lg font-bold tracking-wider">
              {getInitials(record.name)}
            </span>
            <span className="text-[9px] uppercase tracking-widest text-slate-500">
              Row {record.row_number}
            </span>
          </div>
        )}
        {record.rating !== null && (
          <div className="absolute bottom-1 left-1 flex items-center gap-0.5 rounded-md bg-slate-950/85 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 backdrop-blur">
            <Star className="h-2.5 w-2.5 fill-amber-300" />
            <span className="tabular-nums">{record.rating.toFixed(1)}</span>
          </div>
        )}
      </div>

      {/* Details & Actions */}
      <div className="flex min-w-0 flex-1 flex-col justify-between">
        <div>
          <div className="flex items-start justify-between gap-2">
            <h3 className="line-clamp-1 text-sm font-semibold text-slate-100">
              {record.name}
            </h3>
            <span
              className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${style.badge}`}
            >
              {record.status}
            </span>
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
            {record.platform && (
              <span className="rounded bg-slate-800/90 px-1.5 py-0.5 text-slate-300">
                {record.platform}
              </span>
            )}
            {record.genre && <span className="truncate">{record.genre}</span>}
            {record.catalogue_release_year && (
              <span className="text-slate-500">• {record.catalogue_release_year}</span>
            )}
          </div>

          {record.notes && (
            <p className="mt-1 line-clamp-1 text-[11px] text-slate-400/90">
              {record.notes}
            </p>
          )}
        </div>

        {/* Progress + Actions */}
        <div className="mt-2.5">
          <div className="mb-1 flex items-center justify-between text-[11px]">
            <span className="font-medium text-slate-300 tabular-nums">
              Ep {record.episode_watching_now} / {record.episodes_in_season || "?"}
            </span>
            <span className="font-semibold text-slate-400 tabular-nums">
              {record.progress_percent.toFixed(0)}%
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className={`h-full rounded-full transition-all duration-300 ${style.bar}`}
              style={{ width: `${Math.min(100, Math.max(0, record.progress_percent))}%` }}
            />
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={!canIncrement}
              onClick={() => onIncrementEpisode(record)}
              className="flex min-h-[34px] items-center gap-1 rounded-xl bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-300 ring-1 ring-cyan-500/35 transition hover:bg-cyan-500/25 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isUpdating ? "Saving..." : "+1 Ep"}</span>
            </button>

            <div className="flex items-center gap-1.5">
              {needsEnrich && (
                <button
                  type="button"
                  disabled={isEnriching}
                  onClick={() => onEnrich(record)}
                  title="Auto-fill empty Kitsu metadata (M:P)"
                  className="flex min-h-[34px] items-center gap-1 rounded-xl border border-slate-700/80 bg-slate-800/70 px-2.5 py-1.5 text-[11px] font-medium text-indigo-300 transition hover:border-indigo-500/40 disabled:opacity-50"
                >
                  <Sparkles className={`h-3.5 w-3.5 ${isEnriching ? "animate-pulse" : ""}`} />
                  <span className="hidden sm:inline">Enrich</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onEdit(record)}
                aria-label={`Edit ${record.name}`}
                className="flex min-h-[34px] items-center gap-1 rounded-xl border border-slate-700/80 bg-slate-800/70 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition hover:border-slate-600 hover:text-white"
              >
                <Edit3 className="h-3.5 w-3.5" />
                <span>Edit</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}
