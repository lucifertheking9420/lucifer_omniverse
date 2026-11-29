import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { getAuthConfig, omniverseApi } from "./api/client";
import { AnimeFormModal } from "./components/AnimeFormModal";
import { AuthModal } from "./components/AuthModal";
import { BottomNav, type NavTab } from "./components/BottomNav";
import { HeaderBar, type ActiveDomainId } from "./components/HeaderBar";
import { MoviesComingSoon } from "./components/MoviesComingSoon";
import { ToastStack, type ToastMessage } from "./components/ToastStack";
import { DashboardPage } from "./pages/DashboardPage";
import { DiscoverPage } from "./pages/DiscoverPage";
import { HealthPage } from "./pages/HealthPage";
import { WatchlistPage } from "./pages/WatchlistPage";
import type {
  AnimeBootstrapResponse,
  AnimeCreatePayload,
  AnimePatchPayload,
  AnimeRecord,
  AnimeStatus,
  CatalogItem,
} from "./types/media";
import { buildQuickAddPayload, type QuickAddStatus } from "./utils/quickAdd";

export default function App() {
  const [activeDomain, setActiveDomain] = useState<ActiveDomainId>("anime");
  const [activeTab, setActiveTab] = useState<NavTab>("dashboard");
  const [watchlistFilter, setWatchlistFilter] = useState<AnimeStatus | "All">("All");

  const [bootstrap, setBootstrap] = useState<AnimeBootstrapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [updatingRows, setUpdatingRows] = useState<Record<number, boolean>>({});
  const [enrichingRows, setEnrichingRows] = useState<Record<number, boolean>>({});
  const [addingCatalogKey, setAddingCatalogKey] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<AnimeRecord | null>(null);
  const [prefillCatalog, setPrefillCatalog] = useState<CatalogItem | null>(null);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [hasAuthConfigured, setHasAuthConfigured] = useState(
    () => getAuthConfig().mode !== "none"
  );

  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const pushToast = useCallback((type: "success" | "error", text: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const fetchBootstrap = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setLoadError(null);
    try {
      const data = await omniverseApi.bootstrapAnime(forceRefresh);
      setBootstrap(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load Anime Watchlist.";
      setLoadError(msg);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchBootstrap(false);
  }, [fetchBootstrap]);

  // One-tap +1 Episode with optimistic UI update and rollback on failure
  const handleIncrementEpisode = async (record: AnimeRecord) => {
    if (!bootstrap) return;
    const row = record.row_number;
    const snapshot = bootstrap;

    const nextEp = record.episode_watching_now + 1;
    const nextPct =
      record.episodes_in_season > 0
        ? Math.min(100, Math.round((nextEp / record.episodes_in_season) * 1000) / 10)
        : record.progress_percent;

    setUpdatingRows((prev) => ({ ...prev, [row]: true }));
    setBootstrap({
      ...snapshot,
      kpis: {
        ...snapshot.kpis,
        episodes_watched: snapshot.kpis.episodes_watched + 1,
      },
      records: snapshot.records.map((r) =>
        r.row_number === row
          ? { ...r, episode_watching_now: nextEp, progress_percent: nextPct }
          : r
      ),
    });

    try {
      const updated = await omniverseApi.patchAnime(row, {
        expected_name: record.name,
        episode_delta: 1,
      });
      setBootstrap((curr) =>
        curr
          ? {
              ...curr,
              records: curr.records.map((r) => (r.row_number === row ? updated : r)),
            }
          : curr
      );
      pushToast("success", `${record.name}: Ep ${updated.episode_watching_now}`);
      void fetchBootstrap(true);
    } catch (err) {
      // Rollback optimistic update on failure
      setBootstrap(snapshot);
      pushToast(
        "error",
        err instanceof Error ? err.message : `Failed to update ${record.name}; rolled back.`
      );
    } finally {
      setUpdatingRows((prev) => ({ ...prev, [row]: false }));
    }
  };

  const handleCreate = async (payload: AnimeCreatePayload) => {
    const created = await omniverseApi.createAnime(payload);
    pushToast("success", `Added '${created.name}' to Row ${created.row_number}`);
    await fetchBootstrap(true);
  };

  const handleQuickAddCatalogItem = async (
    item: CatalogItem,
    targetStatus: QuickAddStatus
  ) => {
    const key = `${item.external_id}:${targetStatus}`;
    setAddingCatalogKey(key);
    try {
      const payload = buildQuickAddPayload(item, targetStatus);
      const created = await omniverseApi.createAnime(payload);
      pushToast(
        "success",
        `Added '${created.name}' (${created.status}) to Row ${created.row_number}`
      );
      await fetchBootstrap(true);
    } catch (err) {
      pushToast(
        "error",
        err instanceof Error ? err.message : `Failed to add '${item.title}'.`
      );
    } finally {
      setAddingCatalogKey(null);
    }
  };

  const handleUpdate = async (rowNumber: number, payload: AnimePatchPayload) => {
    const updated = await omniverseApi.patchAnime(rowNumber, payload);
    pushToast("success", `Updated '${updated.name}' (Row ${updated.row_number})`);
    await fetchBootstrap(true);
  };

  const handleDelete = async (rowNumber: number, expectedName: string) => {
    await omniverseApi.deleteAnime(rowNumber, expectedName);
    pushToast("success", `Cleared writable cells on Row ${rowNumber}`);
    await fetchBootstrap(true);
  };

  const handleEnrich = async (
    recordOrRow: AnimeRecord | number,
    explicitName?: string,
    externalId?: string
  ) => {
    const row = typeof recordOrRow === "number" ? recordOrRow : recordOrRow.row_number;
    const name = typeof recordOrRow === "number" ? explicitName || "" : recordOrRow.name;
    setEnrichingRows((prev) => ({ ...prev, [row]: true }));
    try {
      const res = await omniverseApi.enrichAnime(row, name, { externalId });
      if (res.enriched_fields.length === 0) {
        pushToast("success", `${name}: M:P metadata already populated.`);
      } else {
        pushToast(
          "success",
          `Enriched ${name} (${res.enriched_fields.length} fields from Kitsu)`
        );
      }
      await fetchBootstrap(true);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Enrichment failed.");
    } finally {
      setEnrichingRows((prev) => ({ ...prev, [row]: false }));
    }
  };

  const openAddModal = (catalogItem?: CatalogItem) => {
    setEditingRecord(null);
    setPrefillCatalog(catalogItem || null);
    setFormOpen(true);
  };

  const openEditModal = (record: AnimeRecord) => {
    setPrefillCatalog(null);
    setEditingRecord(record);
    setFormOpen(true);
  };

  return (
    <div className="min-h-screen bg-[#0b0f17] text-slate-100 pb-24">
      <HeaderBar
        activeDomain={activeDomain}
        onSelectDomain={setActiveDomain}
        onRefresh={() => void fetchBootstrap(true)}
        isRefreshing={refreshing}
        onOpenAuth={() => setAuthModalOpen(true)}
        hasAuthConfigured={hasAuthConfigured}
      />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />

      <main className="mx-auto max-w-6xl px-4 py-5">
        {activeDomain === "movies" ? (
          <MoviesComingSoon onBackToAnime={() => setActiveDomain("anime")} />
        ) : activeTab === "health" ? (
          <HealthPage />
        ) : activeTab === "discover" ? (
          <DiscoverPage
            existingRecords={bootstrap?.records || []}
            onAddFromCatalog={(item) => openAddModal(item)}
            onEnrichRow={(row, name, extId) => handleEnrich(row, name, extId)}
          />
        ) : loading && !bootstrap ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-20 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/70"
                />
              ))}
            </div>
            <div className="h-44 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50" />
          </div>
        ) : loadError && !bootstrap ? (
          <div className="mx-auto max-w-lg rounded-3xl border border-rose-500/35 bg-[#111827] p-6 text-center">
            <AlertTriangle className="mx-auto h-8 w-8 text-amber-400" />
            <h2 className="mt-3 text-base font-bold text-slate-100">
              Unable to Connect to Spreadsheet Brain
            </h2>
            <p className="mt-1.5 text-xs text-slate-400">{loadError}</p>
            <div className="mt-4 flex justify-center gap-2">
              <button
                type="button"
                onClick={() => void fetchBootstrap(true)}
                className="flex items-center gap-1.5 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Retry</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("health")}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-200"
              >
                Open Diagnostics
              </button>
            </div>
          </div>
        ) : bootstrap ? (
          activeTab === "dashboard" ? (
            <DashboardPage
              data={bootstrap}
              updatingRows={updatingRows}
              enrichingRows={enrichingRows}
              addingCatalogKey={addingCatalogKey}
              onIncrementEpisode={handleIncrementEpisode}
              onEdit={openEditModal}
              onEnrich={(rec) => void handleEnrich(rec)}
              onQuickAddCatalogItem={handleQuickAddCatalogItem}
              onOpenWatchlistOngoing={() => {
                setWatchlistFilter("Ongoing");
                setActiveTab("watchlist");
              }}
            />
          ) : (
            <WatchlistPage
              key={watchlistFilter}
              records={bootstrap.records}
              initialStatusFilter={watchlistFilter}
              updatingRows={updatingRows}
              enrichingRows={enrichingRows}
              addingCatalogKey={addingCatalogKey}
              onIncrementEpisode={handleIncrementEpisode}
              onEdit={openEditModal}
              onEnrich={(rec) => void handleEnrich(rec)}
              onQuickAddCatalogItem={handleQuickAddCatalogItem}
            />
          )
        ) : null}
      </main>

      <BottomNav
        activeTab={activeTab}
        onSelectTab={(tab) => {
          if (activeDomain !== "anime") setActiveDomain("anime");
          if (tab === "watchlist") setWatchlistFilter("All");
          setActiveTab(tab);
        }}
        onOpenAdd={() => openAddModal()}
      />

      <AnimeFormModal
        open={formOpen}
        editingRecord={editingRecord}
        prefillCatalogItem={prefillCatalog}
        onClose={() => setFormOpen(false)}
        onCreate={handleCreate}
        onUpdate={handleUpdate}
        onDelete={handleDelete}
      />

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onSaved={() => {
          setHasAuthConfigured(getAuthConfig().mode !== "none");
          void fetchBootstrap(true);
        }}
      />
    </div>
  );
}
