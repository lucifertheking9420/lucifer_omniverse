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

const AUTH_STORAGE_KEY = "omniverse_auth_config";
const DEFAULT_RETRY_DELAYS_MS = [1200, 2500, 4500, 7000];

export function sanitizeApiBaseUrl(raw?: string): string {
  if (!raw) return "";
  let cleaned = raw.trim();
  if (
    cleaned.length >= 2 &&
    ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'")))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned.replace(/\/+$/, "");
}

export function buildApiUrl(baseUrl: string, path: string): string {
  const cleanBase = sanitizeApiBaseUrl(baseUrl);
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${cleanBase}${normalizedPath}`;
}

export function isJsonContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const lower = contentType.toLowerCase();
  return lower.includes("application/json") || lower.includes("+json");
}

const API_BASE = sanitizeApiBaseUrl(
  typeof import.meta !== "undefined" && import.meta.env
    ? (import.meta.env.VITE_API_BASE_URL as string | undefined)
    : ""
);

export function getApiBaseUrl(): string {
  return API_BASE;
}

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

export interface RetryProgressInfo {
  attempt: number;
  maxAttempts: number;
  delayMs: number;
  reason: string;
}

export interface RequestExecutionOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  retryDelaysMs?: number[];
  onRetry?: (info: RetryProgressInfo) => void;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatTargetLabel(baseUrl: string, url: string): string {
  if (baseUrl) return baseUrl;
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin} (set VITE_API_BASE_URL)`;
  }
  return url;
}

export async function executeRequest<T>(
  path: string,
  init: RequestInit = {},
  options: RequestExecutionOptions = {}
): Promise<T> {
  const baseUrl =
    options.baseUrl !== undefined ? sanitizeApiBaseUrl(options.baseUrl) : API_BASE;
  const fetchImpl = options.fetchImpl ?? fetch;
  const retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const url = buildApiUrl(baseUrl, path);
  const targetLabel = formatTargetLabel(baseUrl, url);

  const auth = getAuthConfig();
  const headers = new Headers(init.headers);
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  if (auth.mode === "api_key" && auth.token) {
    headers.set("X-API-Key", auth.token);
  } else if (auth.mode === "bearer" && auth.token) {
    headers.set("Authorization", `Bearer ${auth.token}`);
  }

  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    const canRetry = attempt < retryDelaysMs.length;
    let response: Response;

    try {
      response = await fetchImpl(url, {
        ...init,
        headers,
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        throw err;
      }
      if (canRetry) {
        const delayMs = retryDelaysMs[attempt];
        options.onRetry?.({
          attempt: attempt + 1,
          maxAttempts: retryDelaysMs.length,
          delayMs,
          reason: "network",
        });
        await sleep(delayMs);
        continue;
      }
      throw new OmniverseApiError(
        `Backend is waking up or unreachable at ${targetLabel} — retry in a moment`,
        0,
        "network_error"
      );
    }

    const contentType = response.headers.get("content-type");
    if (!isJsonContentType(contentType)) {
      if (canRetry) {
        const delayMs = retryDelaysMs[attempt];
        options.onRetry?.({
          attempt: attempt + 1,
          maxAttempts: retryDelaysMs.length,
          delayMs,
          reason: "cold_start",
        });
        await sleep(delayMs);
        continue;
      }
      throw new OmniverseApiError(
        `Backend is waking up or unreachable at ${targetLabel} — retry in a moment`,
        response.status || 503,
        "non_json_response"
      );
    }

    let parsedBody: unknown;
    try {
      parsedBody = await response.json();
    } catch {
      if (canRetry) {
        const delayMs = retryDelaysMs[attempt];
        options.onRetry?.({
          attempt: attempt + 1,
          maxAttempts: retryDelaysMs.length,
          delayMs,
          reason: "invalid_json",
        });
        await sleep(delayMs);
        continue;
      }
      throw new OmniverseApiError(
        `Received invalid JSON from backend at ${targetLabel} — retry in a moment`,
        response.status || 502,
        "invalid_json"
      );
    }

    if (!response.ok) {
      const errObj =
        parsedBody && typeof parsedBody === "object"
          ? (parsedBody as Record<string, unknown>)
          : {};
      let detail = `Request failed with status ${response.status}`;
      let errorCode = "http_error";
      if (typeof errObj.detail === "string" && errObj.detail.trim()) {
        detail = errObj.detail;
      } else if (
        Array.isArray(errObj.detail) &&
        errObj.detail[0] &&
        typeof (errObj.detail[0] as Record<string, unknown>).msg === "string"
      ) {
        detail = (errObj.detail[0] as Record<string, unknown>).msg as string;
      }
      if (typeof errObj.error_code === "string" && errObj.error_code.trim()) {
        errorCode = errObj.error_code;
      }

      const isTransientGatewayStatus =
        response.status === 502 || response.status === 503 || response.status === 504;
      if (isTransientGatewayStatus && errorCode !== "configuration_error" && canRetry) {
        const delayMs = retryDelaysMs[attempt];
        options.onRetry?.({
          attempt: attempt + 1,
          maxAttempts: retryDelaysMs.length,
          delayMs,
          reason: `http_${response.status}`,
        });
        await sleep(delayMs);
        continue;
      }
      throw new OmniverseApiError(detail, response.status, errorCode);
    }

    return parsedBody as T;
  }

  throw new OmniverseApiError(
    `Backend is waking up or unreachable at ${targetLabel} — retry in a moment`,
    503,
    "backend_unreachable"
  );
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  options: RequestExecutionOptions = {}
): Promise<T> {
  return executeRequest<T>(path, init, options);
}

export const omniverseApi = {
  getHealth: (onRetry?: (info: RetryProgressInfo) => void) =>
    request<HealthResponse>("/api/v1/health", {}, { onRetry }),
  getDomains: () => request<DomainsResponse>("/api/v1/domains"),
  bootstrapAnime: (refresh = false, onRetry?: (info: RetryProgressInfo) => void) =>
    request<AnimeBootstrapResponse>(
      `/api/v1/anime/bootstrap${refresh ? "?refresh=true" : ""}`,
      {},
      { onRetry }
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
