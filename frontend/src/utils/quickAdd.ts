import type { AnimeCreatePayload, AnimeRecord, CatalogItem } from "../types/media";

export type QuickAddStatus = "Ongoing" | "Plan to Watch" | "Completed";

export function normalizeAnimeTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, " ");
}

function sanitizeHttpsUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const cleaned = url.trim();
  if (cleaned.startsWith("https://")) return cleaned;
  if (cleaned.startsWith("http://")) return `https://${cleaned.slice("http://".length)}`;
  return null;
}

export function isCatalogItemInWatchlist(
  item: CatalogItem,
  records: AnimeRecord[]
): boolean {
  const titleKey = normalizeAnimeTitle(item.title);
  const subtitleKey = item.subtitle ? normalizeAnimeTitle(item.subtitle) : "";
  const sourceUrl = sanitizeHttpsUrl(item.source_url);

  return records.some((record) => {
    const recName = normalizeAnimeTitle(record.name);
    if (recName === titleKey) return true;
    if (subtitleKey && recName === subtitleKey) return true;
    if (sourceUrl && record.catalogue_source_url === sourceUrl) return true;
    return false;
  });
}

export function filterNewCatalogItems(
  items: CatalogItem[],
  records: AnimeRecord[]
): CatalogItem[] {
  return items.filter((item) => !isCatalogItemInWatchlist(item, records));
}

export function buildQuickAddPayload(
  item: CatalogItem,
  targetStatus: QuickAddStatus
): AnimeCreatePayload {
  const knownEpisodes =
    typeof item.episode_count === "number" && item.episode_count > 0
      ? item.episode_count
      : null;

  let episodesInSeason = 0;
  let episodeWatchingNow = 0;

  if (targetStatus === "Ongoing") {
    episodesInSeason = knownEpisodes ?? 1;
    episodeWatchingNow = 0;
  } else if (targetStatus === "Plan to Watch") {
    episodesInSeason = knownEpisodes ?? 0;
    episodeWatchingNow = 0;
  } else {
    // Completed ("Already Watched")
    episodesInSeason = knownEpisodes ?? 1;
    episodeWatchingNow = episodesInSeason;
  }

  const releaseYear =
    typeof item.release_year === "number" &&
    item.release_year >= 1900 &&
    item.release_year <= 2100
      ? item.release_year
      : null;

  return {
    name: item.title.trim(),
    status: targetStatus,
    episode_watching_now: episodeWatchingNow,
    episodes_in_season: episodesInSeason,
    genre: item.genres.slice(0, 3).join(", "),
    platform: "",
    rating: null,
    notes: "",
    franchise: "",
    catalogue_poster_url: sanitizeHttpsUrl(item.poster_url),
    catalogue_synopsis: item.synopsis.trim(),
    catalogue_release_year: releaseYear,
    catalogue_source_url: sanitizeHttpsUrl(item.source_url),
  };
}
