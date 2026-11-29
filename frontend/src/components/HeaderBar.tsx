import { ArrowLeft, Film, KeyRound, RefreshCw, Tv } from "lucide-react";

export type ActiveDomainId = "anime" | "movies";

interface HeaderBarProps {
  activeDomain: ActiveDomainId;
  onSelectDomain: (domain: ActiveDomainId) => void;
  onRefresh: () => void;
  isRefreshing: boolean;
  onOpenAuth: () => void;
  hasAuthConfigured: boolean;
  canGoBack?: boolean;
  onBack?: () => void;
}

export function HeaderBar({
  activeDomain,
  onSelectDomain,
  onRefresh,
  isRefreshing,
  onOpenAuth,
  hasAuthConfigured,
  canGoBack = false,
  onBack,
}: HeaderBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#0b0f17]/90 backdrop-blur-xl">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {canGoBack && onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Go back"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-800 bg-slate-900/80 text-slate-200 transition hover:border-cyan-500/40 hover:text-cyan-300 md:hidden"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400/20 to-indigo-500/20 ring-1 ring-cyan-400/30">
            <span className="text-sm font-black tracking-tight text-cyan-300">LO</span>
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-bold tracking-wide text-slate-100 sm:text-base">
              {activeDomain === "anime" ? "ANIME TRACKER" : "LUCIFER OMNIVERSE"}
            </h1>
            <p className="truncate text-[10px] font-semibold uppercase tracking-widest text-cyan-300/80">
              {activeDomain === "anime"
                ? "Your Personal Anime Universe"
                : "Executive Media Command"}
            </p>
          </div>
        </div>

        {/* Omniverse Domain Switcher */}
        <div className="flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900/80 p-1">
          <button
            type="button"
            onClick={() => onSelectDomain("anime")}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
              activeDomain === "anime"
                ? "bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-500/40"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Tv className="h-3.5 w-3.5" />
            <span>Anime</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectDomain("movies")}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
              activeDomain === "movies"
                ? "bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/40"
                : "text-slate-400 hover:text-slate-200"
            }`}
            title="Movies domain coming soon"
          >
            <Film className="h-3.5 w-3.5" />
            <span className="hidden xs:inline">Movies</span>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-amber-300">
              Soon
            </span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenAuth}
            aria-label="API Auth Settings"
            className={`flex h-9 w-9 items-center justify-center rounded-xl border transition ${
              hasAuthConfigured
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                : "border-slate-800 bg-slate-900/70 text-slate-400 hover:text-slate-200"
            }`}
          >
            <KeyRound className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            aria-label="Refresh data"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-800 bg-slate-900/70 text-slate-300 transition hover:border-cyan-500/40 hover:text-cyan-300 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${isRefreshing ? "animate-spin text-cyan-400" : ""}`} />
          </button>
        </div>
      </div>
    </header>
  );
}
