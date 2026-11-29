import type {
  AnimeBootstrapResponse,
  AnimeCreatePayload,
  AnimePatchPayload,
  AnimeRecord,
  CatalogSearchResponse,
  DomainsResponse,
  EnrichResponse,
  HealthResponse,
} from "../types/media";

const API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
const AUTH_STORAGE_KEY = "omniverse_auth_config";

export interface AuthConfig {
  mode: "none" | "api_key" | "bearer";
  token: string;
}

export function getAuthConfig(): AuthConfig {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return { mode: "none", token: "" };
    const parsed = JSON.parse(raw) as Partial<AuthConfig>;
    return {
      mode: parsed.mode || "none",
      token: parsed.token || "",
    };
  } catch {
    return { mode: "none", token: "" };
  }
}

export function saveAuthConfig(config: AuthConfig): void {
  localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(config));
}

export class OmniverseApiError extends Error {
  status: number;
  errorCode: string;

  constructor(message: string, status: number, errorCode = "api_error") {
    super(message);
    this.name = "OmniverseApiError";
    this.status = status;
    this.errorCode = errorCode;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const auth = getAuthConfig();
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  if (auth.mode === "api_key" && auth.token) {
    headers.set("X-API-Key", auth.token);
  } else if (auth.mode === "bearer" && auth.token) {
    headers.set("Authorization", `Bearer ${auth.token}`);
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  if (!response.ok) {
    let detail = `Request failed with status ${response.status}`;
    let errorCode = "http_error";
    try {
      const errBody = await response.json();
      if (typeof errBody.detail === "string") {
        detail = errBody.detail;
      } else if (Array.isArray(errBody.detail) && errBody.detail[0]?.msg) {
        detail = errBody.detail[0].msg;
      }
      if (typeof errBody.error_code === "string") {
        errorCode = errBody.error_code;
      }
    } catch {
      // Non-JSON response fallback
    }
    throw new OmniverseApiError(detail, response.status, errorCode);
  }

  return (await response.json()) as T;
}

export const omniverseApi = {
  getHealth: () => request<HealthResponse>("/api/v1/health"),
  getDomains: () => request<DomainsResponse>("/api/v1/domains"),
  bootstrapAnime: (refresh = false) =>
    request<AnimeBootstrapResponse>(
      `/api/v1/anime/bootstrap${refresh ? "?refresh=true" : ""}`
    ),
  createAnime: (payload: AnimeCreatePayload) =>
    request<AnimeRecord>("/api/v1/anime", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  patchAnime: (rowNumber: number, payload: AnimePatchPayload) =>
    request<AnimeRecord>(`/api/v1/anime/${rowNumber}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteAnime: (rowNumber: number, expectedName: string) =>
    request<{ row_number: number; cleared_name: string; message: string }>(
      `/api/v1/anime/${rowNumber}?expected_name=${encodeURIComponent(expectedName)}`,
      { method: "DELETE" }
    ),
  searchCatalog: (query: string, domain = "anime", limit = 10) =>
    request<CatalogSearchResponse>(
      `/api/v1/catalog/search?q=${encodeURIComponent(query)}&domain=${encodeURIComponent(domain)}&limit=${limit}`
    ),
  enrichAnime: (
    rowNumber: number,
    expectedName: string,
    opts?: { externalId?: string; query?: string }
  ) =>
    request<EnrichResponse>(`/api/v1/anime/${rowNumber}/enrich`, {
      method: "POST",
      body: JSON.stringify({
        expected_name: expectedName,
        external_id: opts?.externalId,
        query: opts?.query,
      }),
    }),
};
