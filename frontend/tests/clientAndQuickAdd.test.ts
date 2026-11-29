import assert from "node:assert/strict";
import test from "node:test";
import {
  buildApiUrl,
  executeRequest,
  isJsonContentType,
  OmniverseApiError,
  sanitizeApiBaseUrl,
} from "../src/api/client.ts";
import {
  buildQuickAddPayload,
  filterNewCatalogItems,
} from "../src/utils/quickAdd.ts";

test("sanitizeApiBaseUrl trims whitespace, quotes, and trailing slashes", () => {
  assert.equal(sanitizeApiBaseUrl("  https://api.example.com///  "), "https://api.example.com");
  assert.equal(sanitizeApiBaseUrl('"https://api.example.com/"'), "https://api.example.com");
  assert.equal(sanitizeApiBaseUrl("   "), "");
  assert.equal(
    buildApiUrl("https://api.example.com/", "/api/v1/health"),
    "https://api.example.com/api/v1/health"
  );
  assert.equal(buildApiUrl("", "api/v1/health"), "/api/v1/health");
});

test("isJsonContentType validates JSON media types", () => {
  assert.equal(isJsonContentType("application/json"), true);
  assert.equal(isJsonContentType("application/json; charset=utf-8"), true);
  assert.equal(isJsonContentType("application/problem+json"), true);
  assert.equal(isJsonContentType("text/html; charset=utf-8"), false);
  assert.equal(isJsonContentType(null), false);
});

test("executeRequest sends Accept: application/json and handles HTML non-JSON error clearly", async () => {
  let seenAccept = "";
  let calls = 0;

  const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    calls += 1;
    const headers = new Headers(init?.headers);
    seenAccept = headers.get("Accept") || "";
    return new Response("<!doctype html><html><body>Waking up</body></html>", {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }) as typeof fetch;

  await assert.rejects(
    () =>
      executeRequest("/api/v1/health", {}, {
        baseUrl: "https://lucifer-omniverse-api.onrender.com/",
        fetchImpl: mockFetch,
        retryDelaysMs: [1, 1],
      }),
    (err: unknown) => {
      assert(err instanceof OmniverseApiError);
      assert.equal(err.errorCode, "non_json_response");
      assert.match(err.message, /Backend is waking up or unreachable at https:\/\/lucifer-omniverse-api\.onrender\.com/);
      return true;
    }
  );

  assert.equal(seenAccept, "application/json");
  assert.equal(calls, 3);
});

test("executeRequest retries on 502/503 and network errors and succeeds when backend recovers", async () => {
  let calls = 0;
  const retryReasons: string[] = [];

  const mockFetch = (async () => {
    calls += 1;
    if (calls === 1) {
      throw new TypeError("Failed to fetch");
    }
    if (calls === 2) {
      return new Response("<html>Bad Gateway</html>", {
        status: 502,
        headers: { "Content-Type": "text/html" },
      });
    }
    if (calls === 3) {
      return new Response(JSON.stringify({ detail: "Service starting" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ status: "healthy" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  const result = await executeRequest<{ status: string }>(
    "/api/v1/health",
    {},
    {
      baseUrl: "https://lucifer-omniverse-api.onrender.com",
      fetchImpl: mockFetch,
      retryDelaysMs: [1, 1, 1],
      onRetry: (info) => retryReasons.push(info.reason),
    }
  );

  assert.equal(result.status, "healthy");
  assert.equal(calls, 4);
  assert.deepEqual(retryReasons, ["network", "cold_start", "http_503"]);
});

test("executeRequest does not retry JSON configuration_error 503", async () => {
  let calls = 0;
  const mockFetch = (async () => {
    calls += 1;
    return new Response(
      JSON.stringify({
        detail: "Invalid GOOGLE_SERVICE_ACCOUNT_JSON payload.",
        error_code: "configuration_error",
      }),
      {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }
    );
  }) as typeof fetch;

  await assert.rejects(
    () =>
      executeRequest("/api/v1/anime/bootstrap", {}, {
        baseUrl: "https://lucifer-omniverse-api.onrender.com",
        fetchImpl: mockFetch,
        retryDelaysMs: [1, 1],
      }),
    (err: unknown) => {
      assert(err instanceof OmniverseApiError);
      assert.equal(err.status, 503);
      assert.equal(err.errorCode, "configuration_error");
      assert.equal(err.message, "Invalid GOOGLE_SERVICE_ACCOUNT_JSON payload.");
      return true;
    }
  );
  assert.equal(calls, 1);
});

test("quickAdd filters duplicates and builds payloads for Ongoing, Plan to Watch, Completed", () => {
  const sampleItem = {
    external_id: "46231",
    provider: "kitsu",
    domain: "anime",
    title: "Dandadan",
    subtitle: "Dandadan",
    synopsis: "Ghosts vs aliens.",
    release_year: 2024,
    episode_count: 12,
    status: "finished",
    rating: 8.8,
    genres: ["Action", "Comedy", "Sci-Fi", "Supernatural"],
    poster_url: "https://media.kitsu.app/dandadan.jpg",
    source_url: "https://kitsu.io/anime/dandadan",
  };
  const unknownEpItem = {
    ...sampleItem,
    external_id: "999",
    title: "Mystery Show",
    subtitle: "Mystery Show JP",
    source_url: "https://kitsu.io/anime/mystery-show",
    episode_count: null,
  };

  const existing = [
    {
      row_number: 9,
      slot_tier: "primary" as const,
      name: "  dandadan ",
      status: "Ongoing" as const,
      episode_watching_now: 2,
      episodes_in_season: 12,
      progress_percent: 16.7,
      genre: "Action",
      platform: "Netflix",
      rating: null,
      notes: "",
      franchise: "",
      catalogue_poster_url: null,
      catalogue_synopsis: "",
      catalogue_release_year: null,
      catalogue_source_url: null,
      resolved_poster_url: null,
      poster_source: "none" as const,
    },
  ];

  const filtered = filterNewCatalogItems([sampleItem, unknownEpItem], existing);
  assert.deepEqual(
    filtered.map((i) => i.title),
    ["Mystery Show"]
  );

  const watching = buildQuickAddPayload(unknownEpItem, "Ongoing");
  assert.equal(watching.status, "Ongoing");
  assert.equal(watching.episode_watching_now, 0);
  assert.equal(watching.episodes_in_season, 1);
  assert.equal(watching.genre, "Action, Comedy, Sci-Fi");
  assert.equal(watching.catalogue_poster_url, "https://media.kitsu.app/dandadan.jpg");

  const watchLater = buildQuickAddPayload(unknownEpItem, "Plan to Watch");
  assert.equal(watchLater.status, "Plan to Watch");
  assert.equal(watchLater.episode_watching_now, 0);
  assert.equal(watchLater.episodes_in_season, 0);

  const completedKnown = buildQuickAddPayload(sampleItem, "Completed");
  assert.equal(completedKnown.status, "Completed");
  assert.equal(completedKnown.episode_watching_now, 12);
  assert.equal(completedKnown.episodes_in_season, 12);

  const completedUnknown = buildQuickAddPayload(unknownEpItem, "Completed");
  assert.equal(completedUnknown.episode_watching_now, 1);
  assert.equal(completedUnknown.episodes_in_season, 1);
});
