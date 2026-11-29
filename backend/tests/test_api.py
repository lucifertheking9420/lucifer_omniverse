"""FastAPI endpoint tests covering CRUD, caching, Kitsu mock, and optional auth."""

import json
from typing import Tuple

import httpx
import jwt
from fastapi.testclient import TestClient

from app.api.dependencies import get_tracker_service
from app.core.config import Settings, get_settings
from app.core.exceptions import ConfigurationError
from app.main import create_app
from app.providers.kitsu import KitsuCatalogProvider
from app.providers.stubs import TMDBCatalogProvider
from app.repositories.anime_sheets_repo import GoogleSheetsAnimeRepository
from app.schemas.catalog import DomainInfo
from app.services.tracker_service import MediaDomainRegistry, MediaTrackerService
from tests.fakes import FakeSheetGateway


def _mock_kitsu_transport() -> httpx.MockTransport:
    sample_response = {
        "data": [
            {
                "id": "46231",
                "type": "anime",
                "attributes": {
                    "slug": "sousou-no-frieren",
                    "canonicalTitle": "Frieren: Beyond Journey's End",
                    "titles": {"en": "Frieren: Beyond Journey's End", "en_jp": "Sousou no Frieren"},
                    "synopsis": "An elf mage reflects on mortality after defeating the Demon King.",
                    "startDate": "2023-09-29",
                    "episodeCount": 28,
                    "status": "finished",
                    "averageRating": "91.4",
                    "posterImage": {
                        "large": "https://media.kitsu.app/anime/poster_images/46231/large.jpg"
                    },
                },
                "relationships": {
                    "genres": {"data": [{"type": "genres", "id": "1"}, {"type": "genres", "id": "2"}]}
                },
            }
        ],
        "included": [
            {"type": "genres", "id": "1", "attributes": {"name": "Adventure"}},
            {"type": "genres", "id": "2", "attributes": {"name": "Fantasy"}},
        ],
    }

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(status_code=200, content=json.dumps(sample_response))

    return httpx.MockTransport(handler)


def _build_test_client(
    *, auth_enabled: bool = False, api_key: str = "", jwt_secret: str = ""
) -> Tuple[TestClient, FakeSheetGateway]:
    settings = Settings(
        auth_enabled=auth_enabled,
        api_key=api_key,
        jwt_secret=jwt_secret,
        google_spreadsheet_id="test_sheet",
        anime_sheet_tab="Anime Watchlist",
        bootstrap_cache_ttl_seconds=60,
    )
    gw = FakeSheetGateway()
    repo = GoogleSheetsAnimeRepository(gateway=gw, settings=settings)
    kitsu_client = httpx.AsyncClient(transport=_mock_kitsu_transport())
    kitsu = KitsuCatalogProvider(client=kitsu_client)
    tmdb = TMDBCatalogProvider()

    registry = MediaDomainRegistry()
    registry.register(
        info=DomainInfo(
            id="anime",
            label="Anime",
            status="active",
            description="Anime tracker",
            catalog_provider="kitsu",
            storage_target="Google Sheets",
        ),
        repository=repo,
        catalog_provider=kitsu,
    )
    registry.register(
        info=DomainInfo(
            id="movies",
            label="Movies",
            status="coming_soon",
            description="Movies tracker",
            catalog_provider="tmdb",
            storage_target="Planned",
        ),
        repository=None,
        catalog_provider=tmdb,
    )
    service = MediaTrackerService(registry=registry, cache_ttl_seconds=60)

    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_tracker_service] = lambda: service
    return TestClient(app), gw


def test_full_api_crud_cache_and_catalog_flow() -> None:
    client, _ = _build_test_client()

    # Health & Domains
    health = client.get("/api/v1/health")
    assert health.status_code == 200
    assert health.json()["status"] == "healthy"

    domains = client.get("/api/v1/domains")
    assert domains.status_code == 200
    assert [d["id"] for d in domains.json()["domains"]] == ["anime", "movies"]

    # Bootstrap cache hit & write invalidation
    b1 = client.get("/api/v1/anime/bootstrap")
    assert b1.status_code == 200
    assert b1.json()["cached"] is False
    assert len(b1.json()["records"]) == 2

    b2 = client.get("/api/v1/anime/bootstrap")
    assert b2.status_code == 200
    assert b2.json()["cached"] is True

    # Create invalid non-PTW with 0 episodes -> 422
    bad_create = client.post(
        "/api/v1/anime",
        json={
            "name": "Invalid Show",
            "status": "Ongoing",
            "episode_watching_now": 0,
            "episodes_in_season": 0,
        },
    )
    assert bad_create.status_code == 422

    # Valid Create -> prioritized into reserved row 59 and invalidates cache
    created = client.post(
        "/api/v1/anime",
        json={
            "name": "Blue Lock",
            "status": "Ongoing",
            "episode_watching_now": 3,
            "episodes_in_season": 24,
            "genre": "Sports",
            "platform": "Crunchyroll",
        },
    )
    assert created.status_code == 201
    assert created.json()["row_number"] == 59

    b3 = client.get("/api/v1/anime/bootstrap")
    assert b3.json()["cached"] is False
    assert len(b3.json()["records"]) == 3

    # Patch +1 episode
    patched = client.patch(
        "/api/v1/anime/59",
        json={"expected_name": "Blue Lock", "episode_delta": 1},
    )
    assert patched.status_code == 200
    assert patched.json()["episode_watching_now"] == 4

    # Catalog search (Kitsu mocked) & Movies 501 stub
    cat = client.get("/api/v1/catalog/search?q=frieren&domain=anime")
    assert cat.status_code == 200
    assert cat.json()["provider"] == "kitsu"
    assert cat.json()["results"][0]["release_year"] == 2023

    movies_cat = client.get("/api/v1/catalog/search?q=dune&domain=movies")
    assert movies_cat.status_code == 501

    # Enrich Row 9 empty M:P columns from Kitsu
    enriched = client.post(
        "/api/v1/anime/9/enrich",
        json={"expected_name": "Frieren: Beyond Journey's End", "query": "frieren"},
    )
    assert enriched.status_code == 200
    assert set(enriched.json()["enriched_fields"]) == {
        "catalogue_poster_url",
        "catalogue_synopsis",
        "catalogue_release_year",
        "catalogue_source_url",
    }

    # Delete Row 59 safely
    deleted = client.delete("/api/v1/anime/59?expected_name=Blue+Lock")
    assert deleted.status_code == 200
    assert "B" not in deleted.json()["cleared_columns"]


def test_optional_auth_middleware_api_key_and_jwt() -> None:
    secret = "super-secret-test-key-with-32-bytes!"
    client, _ = _build_test_client(
        auth_enabled=True, api_key="omni-key-123", jwt_secret=secret
    )

    # Health remains reachable for readiness probes
    assert client.get("/api/v1/health").status_code == 200

    # Unauthenticated request rejected
    unauth = client.get("/api/v1/anime/bootstrap")
    assert unauth.status_code == 401

    # Valid API Key accepted
    by_key = client.get(
        "/api/v1/anime/bootstrap", headers={"X-API-Key": "omni-key-123"}
    )
    assert by_key.status_code == 200

    # Valid JWT Bearer token accepted
    token = jwt.encode({"sub": "lucifer"}, secret, algorithm="HS256")
    by_jwt = client.get(
        "/api/v1/anime/bootstrap", headers={"Authorization": f"Bearer {token}"}
    )
    assert by_jwt.status_code == 200


def test_health_always_returns_valid_json_on_failure() -> None:
    class FailingGateway(FakeSheetGateway):
        def batch_get(self, ranges, value_render_option="FORMATTED_VALUE"):
            raise ConfigurationError("Invalid GOOGLE_SERVICE_ACCOUNT_JSON payload.")

    settings = Settings(
        google_spreadsheet_id="1TB4LZfmLRSVJ_1MpeJZbEUA4av7N2O8Bdx2ZaoVJ1y4",
        anime_sheet_tab="Anime Watchlist",
    )
    repo = GoogleSheetsAnimeRepository(gateway=FailingGateway(), settings=settings)
    registry = MediaDomainRegistry()
    registry.register(
        info=DomainInfo(
            id="anime",
            label="Anime",
            status="active",
            description="Anime tracker",
            catalog_provider="kitsu",
            storage_target="Google Sheets",
        ),
        repository=repo,
        catalog_provider=None,
    )
    service = MediaTrackerService(registry=registry, cache_ttl_seconds=0)
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_tracker_service] = lambda: service

    client = TestClient(app, raise_server_exceptions=False)
    res = client.get("/api/v1/health")
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("application/json")
    body = res.json()
    assert body["status"] == "unhealthy"
    assert body["http_status"] == 200
    assert body["sheet"]["connected"] is False
    assert "Invalid GOOGLE_SERVICE_ACCOUNT_JSON" in body["sheet"]["error"]
    assert body["sheet"]["diagnostic_hint"]


def test_unhandled_exception_returns_structured_json() -> None:
    class CrashGateway(FakeSheetGateway):
        def batch_get(self, ranges, value_render_option="FORMATTED_VALUE"):
            raise RuntimeError("boom")

    settings = Settings(google_spreadsheet_id="test_sheet")
    repo = GoogleSheetsAnimeRepository(gateway=CrashGateway(), settings=settings)
    registry = MediaDomainRegistry()
    registry.register(
        info=DomainInfo(
            id="anime",
            label="Anime",
            status="active",
            description="Anime tracker",
            catalog_provider="kitsu",
            storage_target="Google Sheets",
        ),
        repository=repo,
        catalog_provider=None,
    )
    service = MediaTrackerService(registry=registry, cache_ttl_seconds=0)
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_tracker_service] = lambda: service

    client = TestClient(app, raise_server_exceptions=False)
    res = client.get("/api/v1/anime/bootstrap")
    assert res.status_code == 500
    assert res.headers["content-type"].startswith("application/json")
    assert res.json()["error_code"] == "internal_error"


def test_universal_search_quick_add_statuses_and_formula_safety() -> None:
    client, gw = _build_test_client()

    # 1. "+ Watching" (Ongoing): totalEpisodes defaults to 1 if unknown, currentEpisode = 0
    watching = client.post(
        "/api/v1/anime",
        json={
            "name": "Dandadan",
            "status": "Ongoing",
            "episode_watching_now": 0,
            "episodes_in_season": 12,
            "genre": "Action, Comedy, Sci-Fi",
            "catalogue_poster_url": "https://media.kitsu.app/dandadan.jpg",
            "catalogue_synopsis": "Aliens and ghosts collide.",
            "catalogue_release_year": 2024,
            "catalogue_source_url": "https://kitsu.io/anime/dandadan",
        },
    )
    assert watching.status_code == 201
    w_data = watching.json()
    assert w_data["row_number"] == 59
    assert w_data["status"] == "Ongoing"
    assert w_data["episode_watching_now"] == 0
    assert w_data["episodes_in_season"] == 12
    assert gw.cells[(59, 6)] == "=IF(E59>0, D59/E59, 0)"
    assert gw.cells[(59, 7)] == '=IF(E59>0, SPARKLINE(D59, {"charttype","bar";"max",E59}), "")'
    assert (59, 2) not in gw.cells

    # 2. "Watch Later" (Plan to Watch): totalEpisodes = 0 when unknown, currentEpisode = 0
    watch_later = client.post(
        "/api/v1/anime",
        json={
            "name": "Sakamoto Days",
            "status": "Plan to Watch",
            "episode_watching_now": 0,
            "episodes_in_season": 0,
            "genre": "Action, Comedy",
            "catalogue_poster_url": "https://media.kitsu.app/sakamoto.jpg",
            "catalogue_synopsis": "Retired hitman runs a convenience store.",
            "catalogue_release_year": 2025,
            "catalogue_source_url": "https://kitsu.io/anime/sakamoto-days",
        },
    )
    assert watch_later.status_code == 201
    wl_data = watch_later.json()
    assert wl_data["row_number"] == 60
    assert wl_data["status"] == "Plan to Watch"
    assert wl_data["episode_watching_now"] == 0
    assert wl_data["episodes_in_season"] == 0
    assert (60, 2) not in gw.cells

    # 3. "Already Watched" (Completed): currentEpisode == totalEpisodes, M:P populated
    completed = client.post(
        "/api/v1/anime",
        json={
            "name": "Cyberpunk: Edgerunners",
            "status": "Completed",
            "episode_watching_now": 10,
            "episodes_in_season": 10,
            "genre": "Action, Sci-Fi",
            "catalogue_poster_url": "https://media.kitsu.app/edgerunners.jpg",
            "catalogue_synopsis": "Night City street kid becomes an edgerunner.",
            "catalogue_release_year": 2022,
            "catalogue_source_url": "https://kitsu.io/anime/cyberpunk-edgerunners",
        },
    )
    assert completed.status_code == 201
    c_data = completed.json()
    assert c_data["row_number"] == 61
    assert c_data["status"] == "Completed"
    assert c_data["episode_watching_now"] == 10
    assert c_data["episodes_in_season"] == 10
    assert c_data["progress_percent"] == 100.0
    assert c_data["catalogue_poster_url"] == "https://media.kitsu.app/edgerunners.jpg"
    assert c_data["catalogue_release_year"] == 2022
    assert (61, 2) not in gw.cells

    # Duplicate check rejects re-adding Dandadan
    dup = client.post(
        "/api/v1/anime",
        json={
            "name": "dandadan",
            "status": "Completed",
            "episode_watching_now": 12,
            "episodes_in_season": 12,
        },
    )
    assert dup.status_code == 409
