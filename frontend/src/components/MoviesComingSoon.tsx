import { Clapperboard, Film, Sparkles } from "lucide-react";

interface MoviesComingSoonProps {
  onBackToAnime: () => void;
}

export function MoviesComingSoon({ onBackToAnime }: MoviesComingSoonProps) {
  return (
    <div className="mx-auto max-w-xl rounded-3xl border border-slate-800/90 bg-[#111827]/95 p-6 text-center shadow-xl">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-500/15 ring-1 ring-indigo-500/35">
        <Film className="h-7 w-7 text-indigo-300" />
      </div>
      <span className="mt-4 inline-block rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-amber-300">
        Omniverse Module 2 • Coming Soon
      </span>
      <h2 className="mt-3 text-lg font-bold text-slate-100">Movies Tracker &amp; TMDB Adapter</h2>
      <p className="mt-2 text-xs leading-relaxed text-slate-400">
        The <code className="text-indigo-300">movies</code> domain is already registered in the
        backend <code className="text-cyan-300">MediaDomainRegistry</code> with a{" "}
        <code className="text-indigo-300">TMDBCatalogProvider</code> scaffold. Once a Movies sheet
        tab and <code className="text-slate-300">TMDB_API_KEY</code> are attached, it plugs right
        into this executive shell without changing auth, routing, or UI.
      </p>

      <div className="mt-5 grid grid-cols-2 gap-2.5 text-left text-xs">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3">
          <div className="flex items-center gap-1.5 font-semibold text-slate-200">
            <Clapperboard className="h-3.5 w-3.5 text-indigo-400" />
            Watchlist Adapter
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            Dedicated Movies tab repository implementing MediaRepository.
          </p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3">
          <div className="flex items-center gap-1.5 font-semibold text-slate-200">
            <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
            TMDB Metadata
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            Posters, runtime, release year &amp; genre enrichment.
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={onBackToAnime}
        className="mt-6 rounded-xl bg-gradient-to-r from-cyan-400 to-indigo-500 px-5 py-2.5 text-xs font-bold text-slate-950"
      >
        Switch Back to Anime
      </button>
    </div>
  );
}
