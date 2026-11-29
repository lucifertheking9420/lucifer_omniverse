import { useEffect, useState } from "react";
import { Search, Trash2, X } from "lucide-react";
import { omniverseApi } from "../api/client";
import {
  ANIME_STATUSES,
  type AnimeCreatePayload,
  type AnimePatchPayload,
  type AnimeRecord,
  type AnimeStatus,
  type CatalogItem,
} from "../types/media";

interface AnimeFormModalProps {
  open: boolean;
  editingRecord: AnimeRecord | null;
  prefillCatalogItem?: CatalogItem | null;
  onClose: () => void;
  onCreate: (payload: AnimeCreatePayload) => Promise<void>;
  onUpdate: (rowNumber: number, payload: AnimePatchPayload) => Promise<void>;
  onDelete: (rowNumber: number, expectedName: string) => Promise<void>;
}

export function AnimeFormModal({
  open,
  editingRecord,
  prefillCatalogItem,
  onClose,
  onCreate,
  onUpdate,
  onDelete,
}: AnimeFormModalProps) {
  const isEditing = Boolean(editingRecord);

  const [name, setName] = useState("");
  const [status, setStatus] = useState<AnimeStatus>("Ongoing");
  const [epNow, setEpNow] = useState("0");
  const [epTotal, setEpTotal] = useState("12");
  const [genre, setGenre] = useState("");
  const [platform, setPlatform] = useState("");
  const [rating, setRating] = useState("");
  const [notes, setNotes] = useState("");
  const [franchise, setFranchise] = useState("");
  const [catPoster, setCatPoster] = useState("");
  const [catSynopsis, setCatSynopsis] = useState("");
  const [catYear, setCatYear] = useState("");
  const [catSource, setCatSource] = useState("");

  const [kitsuQuery, setKitsuQuery] = useState("");
  const [kitsuResults, setKitsuResults] = useState<CatalogItem[]>([]);
  const [kitsuLoading, setKitsuLoading] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setConfirmDelete(false);
    setKitsuResults([]);

    if (editingRecord) {
      setName(editingRecord.name);
      setStatus(editingRecord.status);
      setEpNow(String(editingRecord.episode_watching_now));
      setEpTotal(String(editingRecord.episodes_in_season));
      setGenre(editingRecord.genre);
      setPlatform(editingRecord.platform);
      setRating(editingRecord.rating !== null ? String(editingRecord.rating) : "");
      setNotes(editingRecord.notes);
      setFranchise(editingRecord.franchise);
      setCatPoster(editingRecord.catalogue_poster_url || "");
      setCatSynopsis(editingRecord.catalogue_synopsis);
      setCatYear(
        editingRecord.catalogue_release_year !== null
          ? String(editingRecord.catalogue_release_year)
          : ""
      );
      setCatSource(editingRecord.catalogue_source_url || "");
    } else if (prefillCatalogItem) {
      setName(prefillCatalogItem.title);
      setStatus("Plan to Watch");
      setEpNow("0");
      setEpTotal(
        prefillCatalogItem.episode_count !== null
          ? String(prefillCatalogItem.episode_count)
          : "0"
      );
      setGenre(prefillCatalogItem.genres.slice(0, 3).join(", "));
      setPlatform("");
      setRating("");
      setNotes("");
      setFranchise("");
      setCatPoster(prefillCatalogItem.poster_url || "");
      setCatSynopsis(prefillCatalogItem.synopsis);
      setCatYear(
        prefillCatalogItem.release_year !== null
          ? String(prefillCatalogItem.release_year)
          : ""
      );
      setCatSource(prefillCatalogItem.source_url || "");
    } else {
      setName("");
      setStatus("Ongoing");
      setEpNow("0");
      setEpTotal("12");
      setGenre("");
      setPlatform("");
      setRating("");
      setNotes("");
      setFranchise("");
      setCatPoster("");
      setCatSynopsis("");
      setCatYear("");
      setCatSource("");
      setKitsuQuery("");
    }
  }, [open, editingRecord, prefillCatalogItem]);

  if (!open) return null;

  const handleQuickKitsuSearch = async () => {
    const q = (kitsuQuery || name).trim();
    if (!q) return;
    setKitsuLoading(true);
    try {
      const res = await omniverseApi.searchCatalog(q, "anime", 4);
      setKitsuResults(res.results);
    } catch {
      setError("Kitsu lookup failed; you can still fill fields manually.");
    } finally {
      setKitsuLoading(false);
    }
  };

  const applyCatalogItem = (item: CatalogItem) => {
    setName(item.title);
    if (item.episode_count !== null) setEpTotal(String(item.episode_count));
    if (item.genres.length > 0) setGenre(item.genres.slice(0, 3).join(", "));
    if (item.poster_url) setCatPoster(item.poster_url);
    if (item.synopsis) setCatSynopsis(item.synopsis);
    if (item.release_year !== null) setCatYear(String(item.release_year));
    if (item.source_url) setCatSource(item.source_url);
    setKitsuResults([]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsedNow = Number.parseInt(epNow, 10);
    const parsedTotal = Number.parseInt(epTotal, 10);
    const parsedRating = rating.trim() ? Number.parseFloat(rating) : null;
    const parsedYear = catYear.trim() ? Number.parseInt(catYear, 10) : null;

    if (!name.trim()) {
      setError("Anime name is required.");
      return;
    }
    if (Number.isNaN(parsedNow) || parsedNow < 0) {
      setError("Episode watching now must be >= 0.");
      return;
    }
    if (Number.isNaN(parsedTotal) || parsedTotal < 0) {
      setError("Episodes in season must be >= 0.");
      return;
    }
    if (parsedTotal === 0 && status !== "Plan to Watch") {
      setError("Episodes in season must be >= 1 unless status is 'Plan to Watch'.");
      return;
    }
    if (parsedTotal > 0 && parsedNow > parsedTotal) {
      setError("Episode watching now cannot exceed episodes in season.");
      return;
    }
    if (parsedRating !== null && (Number.isNaN(parsedRating) || parsedRating < 0 || parsedRating > 10)) {
      setError("Rating must be between 0.0 and 10.0.");
      return;
    }

    setSubmitting(true);
    try {
      if (editingRecord) {
        const patch: AnimePatchPayload = {
          expected_name: editingRecord.name,
          name: name.trim(),
          status,
          episode_watching_now: parsedNow,
          episodes_in_season: parsedTotal,
          genre: genre.trim(),
          platform: platform.trim(),
          rating: parsedRating,
          notes: notes.trim(),
          franchise: franchise.trim(),
          catalogue_poster_url: catPoster.trim() || null,
          catalogue_synopsis: catSynopsis.trim(),
          catalogue_release_year: parsedYear,
          catalogue_source_url: catSource.trim() || null,
        };
        await onUpdate(editingRecord.row_number, patch);
      } else {
        const create: AnimeCreatePayload = {
          name: name.trim(),
          status,
          episode_watching_now: parsedNow,
          episodes_in_season: parsedTotal,
          genre: genre.trim(),
          platform: platform.trim(),
          rating: parsedRating,
          notes: notes.trim(),
          franchise: franchise.trim(),
          catalogue_poster_url: catPoster.trim() || null,
          catalogue_synopsis: catSynopsis.trim(),
          catalogue_release_year: parsedYear,
          catalogue_source_url: catSource.trim() || null,
        };
        await onCreate(create);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save anime.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!editingRecord) return;
    setSubmitting(true);
    setError(null);
    try {
      await onDelete(editingRecord.row_number, editingRecord.name);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-slate-800 bg-[#111827] p-5 shadow-2xl sm:rounded-3xl">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-100">
              {isEditing ? `Edit Row ${editingRecord?.row_number}` : "Add Anime to Watchlist"}
            </h2>
            <p className="text-[11px] text-slate-400">
              {isEditing
                ? "Cell-level update with optimistic row verification"
                : "Auto-assigns reserved rows 59–77 first with F/G formula protection"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Optional Kitsu Quick Prefill when adding */}
        {!isEditing && (
          <div className="mt-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-2.5">
            <div className="flex gap-2">
              <input
                type="text"
                value={kitsuQuery}
                onChange={(e) => setKitsuQuery(e.target.value)}
                placeholder="Quick pre-fill from Kitsu (e.g. Dandadan)..."
                className="flex-1 rounded-xl border border-slate-700/80 bg-slate-950/70 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-500"
              />
              <button
                type="button"
                onClick={handleQuickKitsuSearch}
                disabled={kitsuLoading}
                className="flex items-center gap-1 rounded-xl bg-indigo-500/20 px-3 py-2 text-xs font-semibold text-indigo-300 ring-1 ring-indigo-500/40"
              >
                <Search className="h-3.5 w-3.5" />
                <span>{kitsuLoading ? "..." : "Lookup"}</span>
              </button>
            </div>
            {kitsuResults.length > 0 && (
              <div className="mt-2 space-y-1.5">
                {kitsuResults.map((item) => (
                  <button
                    key={item.external_id}
                    type="button"
                    onClick={() => applyCatalogItem(item)}
                    className="flex w-full items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-2 text-left hover:border-cyan-500/40"
                  >
                    {item.poster_url && (
                      <img
                        src={item.poster_url}
                        alt={item.title}
                        className="h-10 w-7 rounded object-cover"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-slate-100">
                        {item.title}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {item.release_year || "N/A"} • {item.episode_count ?? "?"} eps
                      </div>
                    </div>
                    <span className="text-[10px] font-semibold text-cyan-300">Use</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="mt-3 rounded-xl border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-300">
              Anime Name *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-cyan-500"
            />
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as AnimeStatus)}
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-2.5 text-xs text-slate-100 outline-none focus:border-cyan-500"
              >
                {ANIME_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">Ep Now</label>
              <input
                type="number"
                min={0}
                value={epNow}
                onChange={(e) => setEpNow(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm text-slate-100 tabular-nums outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">Season Eps</label>
              <input
                type="number"
                min={status === "Plan to Watch" ? 0 : 1}
                value={epTotal}
                onChange={(e) => setEpTotal(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm text-slate-100 tabular-nums outline-none focus:border-cyan-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">Genre</label>
              <input
                type="text"
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
                placeholder="Action, Fantasy"
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">Platform</label>
              <input
                type="text"
                value={platform}
                onChange={(e) => setPlatform(e.target.value)}
                placeholder="Crunchyroll, Netflix"
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">
                Rating (0–10)
              </label>
              <input
                type="number"
                step="0.1"
                min={0}
                max={10}
                value={rating}
                onChange={(e) => setRating(e.target.value)}
                placeholder="8.5"
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 tabular-nums outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-300">Franchise</label>
              <input
                type="text"
                value={franchise}
                onChange={(e) => setFranchise(e.target.value)}
                placeholder="Optional franchise"
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-500"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-300">
              Notes / Current Arc
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Shibuya Incident Arc..."
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-500"
            />
          </div>

          <details className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
            <summary className="cursor-pointer text-xs font-semibold text-slate-300">
              Catalogue Metadata (Cols M:P)
            </summary>
            <div className="mt-2.5 space-y-2.5">
              <input
                type="url"
                value={catPoster}
                onChange={(e) => setCatPoster(e.target.value)}
                placeholder="Poster HTTPS URL (Col M)"
                className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-500"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={1900}
                  max={2100}
                  value={catYear}
                  onChange={(e) => setCatYear(e.target.value)}
                  placeholder="Release Year (Col O)"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-500"
                />
                <input
                  type="url"
                  value={catSource}
                  onChange={(e) => setCatSource(e.target.value)}
                  placeholder="Source HTTPS URL (Col P)"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-500"
                />
              </div>
              <textarea
                rows={2}
                value={catSynopsis}
                onChange={(e) => setCatSynopsis(e.target.value)}
                placeholder="Synopsis (Col N)"
                className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-xs text-slate-100 outline-none focus:border-cyan-500"
              />
            </div>
          </details>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            {isEditing ? (
              !confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Clear Row</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleDelete}
                  className="flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2 text-xs font-bold text-white hover:bg-rose-500"
                >
                  <span>Confirm Clear Row</span>
                </button>
              )
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-gradient-to-r from-cyan-400 to-indigo-500 px-5 py-2 text-xs font-bold text-slate-950 shadow-lg shadow-cyan-500/20 disabled:opacity-50"
              >
                {submitting ? "Saving..." : isEditing ? "Save Changes" : "Add Anime"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
