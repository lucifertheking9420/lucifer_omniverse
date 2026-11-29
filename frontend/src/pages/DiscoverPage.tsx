import { useState } from "react";
import { Compass, Search } from "lucide-react";
import { omniverseApi } from "../api/client";
import { CatalogCard } from "../components/CatalogCard";
import type { AnimeRecord, CatalogItem } from "../types/media";

interface DiscoverPageProps {
  existingRecords: AnimeRecord[];
  onAddFromCatalog: (item: CatalogItem) => void;
  onEnrichRow: (rowNumber: number, expectedName: string, externalId: string) => Promise<void>;
}

export function DiscoverPage({
  existingRecords,
  onAddFromCatalog,
  onEnrichRow,
}: DiscoverPageProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CatalogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = query.trim();
    if (!cleaned) return;
    setLoading(true);
    setError(null);
    setSearched(true);
    try {
      const res = await omniverseApi.searchCatalog(cleaned, "anime", 10);
      setResults(res.results);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Catalog search failed.");
      setResults([]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-800/90 bg-[#111827]/90 p-4">
        <div className="flex items-center gap-2">
          <Compass className="h-4 w-4 text-cyan-400" />
          <h2 className="text-sm font-bold text-slate-100">Kitsu Anime Catalog</h2>
        </div>
        <p className="mt-1 text-xs text-slate-400">
          Search Kitsu metadata to add new seasons with posters &amp; synopses, or enrich empty
          columns (M:P) on existing watchlist rows.
        </p>

        <form onSubmit={handleSearch} className="mt-3 flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search Kitsu (e.g. Frieren, Dandadan, Chainsaw Man)..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950/70 py-2.5 pl-9 pr-3 text-sm text-slate-100 outline-none focus:border-cyan-500"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="rounded-xl bg-gradient-to-r from-cyan-400 to-indigo-500 px-4 py-2 text-xs font-bold text-slate-950 disabled:opacity-50"
          >
            {loading ? "Searching..." : "Search"}
          </button>
        </form>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-950/50 p-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      {searched && !loading && results.length === 0 && !error && (
        <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-400">
          No results found on Kitsu for &ldquo;{query}&rdquo;.
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {results.map((item) => (
          <CatalogCard
            key={item.external_id}
            item={item}
            existingRecords={existingRecords}
            onAddFromCatalog={onAddFromCatalog}
            onEnrichRow={onEnrichRow}
          />
        ))}
      </div>
    </div>
  );
}
