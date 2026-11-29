import { useEffect, useMemo, useState } from "react";
import { omniverseApi } from "../api/client";
import type { AnimeRecord, CatalogItem } from "../types/media";
import { filterNewCatalogItems } from "../utils/quickAdd";

const SEARCH_DEBOUNCE_MS = 350;
const MIN_CATALOG_QUERY_LENGTH = 2;

export interface UniversalSearchState {
  trimmedQuery: string;
  hasMinCatalogQuery: boolean;
  catalogResults: CatalogItem[];
  catalogLoading: boolean;
  catalogError: string | null;
}

export function useUniversalSearch(
  query: string,
  existingRecords: AnimeRecord[]
): UniversalSearchState {
  const trimmedQuery = query.trim();
  const hasMinCatalogQuery = trimmedQuery.length >= MIN_CATALOG_QUERY_LENGTH;

  const [rawResults, setRawResults] = useState<CatalogItem[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  useEffect(() => {
    if (!hasMinCatalogQuery) {
      setRawResults([]);
      setCatalogLoading(false);
      setCatalogError(null);
      return;
    }

    let cancelled = false;
    setCatalogLoading(true);
    setCatalogError(null);

    const timer = window.setTimeout(async () => {
      try {
        const response = await omniverseApi.searchCatalog(trimmedQuery, "anime", 10);
        if (!cancelled) {
          setRawResults(response.results);
          setCatalogError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setRawResults([]);
          setCatalogError(
            err instanceof Error ? err.message : "Failed to search Kitsu catalogue."
          );
        }
      } finally {
        if (!cancelled) {
          setCatalogLoading(false);
        }
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmedQuery, hasMinCatalogQuery]);

  const catalogResults = useMemo(
    () => filterNewCatalogItems(rawResults, existingRecords),
    [rawResults, existingRecords]
  );

  return {
    trimmedQuery,
    hasMinCatalogQuery,
    catalogResults,
    catalogLoading,
    catalogError,
  };
}
