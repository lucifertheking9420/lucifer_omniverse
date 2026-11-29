export type AnimeStatus =
  | "Completed"
  | "Ongoing"
  | "Plan to Watch"
  | "On Hold"
  | "Dropped";

export const ANIME_STATUSES: AnimeStatus[] = [
  "Ongoing",
  "Completed",
  "Plan to Watch",
  "On Hold",
  "Dropped",
];

export interface KPISummary {
  total_seasons: number;
  completed_anime: number;
  episodes_watched: number;
  hours_watched: number;
  active_series: number;
  average_rating: number;
  raw: Record<string, string>;
}

export interface CapacitySummary {
  total_slots: number;
  used_slots: number;
  remaining_slots: number;
  primary_used: number;
  primary_remaining: number;
  reserved_used: number;
  reserved_remaining: number;
}

export interface AnimeRecord {
  row_number: number;
  slot_tier: "primary" | "reserved";
  name: string;
  status: AnimeStatus;
  episode_watching_now: number;
  episodes_in_season: number;
  progress_percent: number;
  genre: string;
  platform: string;
  rating: number | null;
  notes: string;
  franchise: string;
  catalogue_poster_url: string | null;
  catalogue_synopsis: string;
  catalogue_release_year: number | null;
  catalogue_source_url: string | null;
  resolved_poster_url: string | null;
  poster_source: "catalogue" | "sheet_b9_rule" | "none";
}

export interface AnimeBootstrapResponse {
  domain: string;
  kpis: KPISummary;
  records: AnimeRecord[];
  capacity: CapacitySummary;
  cached: boolean;
  fetched_at: string;
}

export interface AnimeCreatePayload {
  name: string;
  status: AnimeStatus;
  episode_watching_now: number;
  episodes_in_season: number;
  genre?: string;
  platform?: string;
  rating?: number | null;
  notes?: string;
  franchise?: string;
  catalogue_poster_url?: string | null;
  catalogue_synopsis?: string;
  catalogue_release_year?: number | null;
  catalogue_source_url?: string | null;
}

export interface AnimePatchPayload {
  expected_name: string;
  name?: string;
  status?: AnimeStatus;
  episode_watching_now?: number;
  episode_delta?: number;
  episodes_in_season?: number;
  genre?: string;
  platform?: string;
  rating?: number | null;
  notes?: string;
  franchise?: string;
  catalogue_poster_url?: string | null;
  catalogue_synopsis?: string;
  catalogue_release_year?: number | null;
  catalogue_source_url?: string | null;
}

export interface CatalogItem {
  external_id: string;
  provider: string;
  domain: string;
  title: string;
  subtitle: string | null;
  synopsis: string;
  release_year: number | null;
  episode_count: number | null;
  status: string | null;
  rating: number | null;
  genres: string[];
  poster_url: string | null;
  source_url: string | null;
}

export interface CatalogSearchResponse {
  domain: string;
  provider: string;
  query: string;
  results: CatalogItem[];
}

export interface DomainInfo {
  id: string;
  label: string;
  status: "active" | "coming_soon";
  description: string;
  catalog_provider: string;
  storage_target: string;
}

export interface DomainsResponse {
  domains: DomainInfo[];
}

export interface HealthResponse {
  status: "healthy" | "degraded" | "unhealthy";
  http_status?: number;
  app_name: string;
  version: string;
  auth_enabled: boolean;
  checked_at: string;
  sheet: {
    connected: boolean;
    spreadsheet_id: string;
    tab_name: string;
    latency_ms: number | null;
    error: string | null;
    diagnostic_hint?: string | null;
    credential_source?: string | null;
  };
  kpis: {
    valid: boolean;
    missing_or_invalid: string[];
    values: Record<string, string>;
  };
  formulas: {
    b9_valid: boolean;
    b9_regex_rules_count: number;
    fg_healthy: boolean;
    f9_present: boolean;
    g9_present: boolean;
    rows_missing_fg: number[];
  };
  capacity: CapacitySummary | null;
  active_domains: string[];
}

export interface EnrichResponse {
  record: AnimeRecord;
  enriched_fields: string[];
  provider: string;
  matched_title: string | null;
}
