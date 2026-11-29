"""Unit tests for AppsScriptGateway, AppsScriptAnimeRepository, and Python Jinja2 Web UI."""

import json
from typing import Any, Dict, List

import httpx
import pytest
from fastapi.testclient import TestClient

from app.api.dependencies import get_tracker_service
from app.core.config import Settings, get_settings
from app.core.exceptions import (
    ConfigurationError,
    DuplicateEntryError,
    OptimisticLockError,
    ProtectedCellError,
    SheetCapacityError,
    ValidationRuleError,
)
from app.domain.constants import AnimeStatus
from app.main import create_app
from app.providers.stubs import TMDBCatalogProvider
from app.repositories.apps_script_gateway import AppsScriptGateway
from app.repositories.apps_script_repo import AppsScriptAnimeRepository
from app.schemas.anime import AnimeCreateRequest, AnimePatchRequest
from app.schemas.catalog import CatalogItem, DomainInfo
from app.services.tracker_service import MediaDomainRegistry, MediaTrackerService


def _sample_record(row_number: int = 59, name: str = "Dandadan", ep_now: int = 0) -> Dict[str, Any]:
    return {
        "row_number": row_number,
        "slot_tier": "reserved" if row_number >= 59 else "primary",
        "name": name,
        "status": "Ongoing",
        "episode_watching_now": ep_now,
        "episodes_in_season": 12,
        "progress_percent": round((ep_now / 12) * 100.0, 1),
        "genre": "Action, Comedy",
        "platform": "Netflix",
        "rating": 8.8,
        "notes": "",
        "franchise": "",
        "catalogue_poster_url": "https://media.kitsu.app/dandadan.jpg",
        "catalogue_synopsis": "Aliens and ghosts.",
        "catalogue_release_year": 2024,
        "catalogue_source_url": "https://kitsu.io/anime/dandadan",
        "resolved_poster_url": "https://media.kitsu.app/dandadan.jpg",
        "poster_source": "catalogue",
    }


def _mock_apps_script_transport(captured_requests: List[Dict[str, Any]]) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        # Simulate Google Apps Script 302 redirect -> script.googleusercontent.com/macros/echo
        if request.url.host == "script.google.com":
            body_text = request.content.decode("utf-8") if request.content else ""
            payload = json.loads(body_text) if body_text else {}
            captured_requests.append(
                {
                    "method": request.method,
                    "params": dict(request.url.params),
                    "payload": payload,
                }
            )
            action = request.url.params.get("action") or payload.get("action") or ""
            return httpx.Response(
                status_code=302,
                headers={
                    "Location": f"https://script.googleusercontent.com/macros/echo?action={action}"
                },
            )

        action = request.url.params.get("action", "")
        last = captured_requests[-1] if captured_requests else {}
        payload = last.get("payload", {})

        if action == "diagnostics":
            return httpx.Response(
                200,
                json={
                    "ok": True,
                    "status": "healthy",
                    "sheet": {
                        "connected": True,
                        "spreadsheet_id": "1TB4LZfmLRSVJ_1MpeJZbEUA4av7N2O8Bdx2ZaoVJ1y4",
                        "tab_name": "Anime Watchlist",
                        "credential_source": "Google Apps Script Web App (/exec)",
                    },
                    "kpis": {"valid": True, "missing_or_invalid": [], "values": {"A5": "51"}},
                    "formulas": {
                        "b9_valid": True,
                        "b9_regex_rules_count": 38,
                        "fg_healthy": True,
                        "f9_present": True,
                        "g9_present": True,
                        "rows_missing_fg": [],
                    },
                    "capacity": {
                        "total_slots": 69,
                        "used_slots": 51,
                        "remaining_slots": 18,
                        "primary_used": 50,
                        "primary_remaining": 0,
                        "reserved_used": 1,
                        "reserved_remaining": 18,
                    },
                },
            )

        if action in ("bootstrap", "getData"):
            return httpx.Response(
                200,
                json={
                    "ok": True,
                    "kpis": {
                        "total_seasons": 51,
                        "completed_anime": 19,
                        "episodes_watched": 2713,
                        "hours_watched": 1085.2,
                        "active_series": 4,
                        "average_rating": 9.05,
                        "raw": {"A5": "51"},
                    },
                    "records": [_sample_record(59, "Dandadan", 2)],
                    "capacity": {
                        "total_slots": 69,
                        "used_slots": 51,
                        "remaining_slots": 18,
                        "primary_used": 50,
                        "primary_remaining": 0,
                        "reserved_used": 1,
                        "reserved_remaining": 18,
                    },
                    "fetched_at": "2026-11-29T08:00:00Z",
                },
            )

        if action == "getStats":
            return httpx.Response(
                200,
                json={
                    "ok": True,
                    "kpis": {
                        "total_seasons": 51,
                        "completed_anime": 19,
                        "episodes_watched": 2713,
                        "hours_watched": 1085.2,
                        "active_series": 4,
                        "average_rating": 9.05,
                    },
                    "total_records": 1,
                },
            )

        if action == "getById":
            row_num = int(payload.get("rowNumber") or request.url.params.get("rowNumber") or 59)
            return httpx.Response(200, json={"ok": True, "record": _sample_record(row_num, "Dandadan", 2)})

        if action == "searchKitsu":
            return httpx.Response(
                200,
                json={
                    "ok": True,
                    "domain": "anime",
                    "provider": "kitsu",
                    "results": [{"external_id": "46231", "title": "Frieren: Beyond Journey's End"}],
                },
            )

        if action == "add":
            if str(payload.get("name", "")).strip().lower() == "existing show":
                return httpx.Response(
                    200,
                    json={
                        "ok": False,
                        "error": "Anime 'Existing Show' already exists at row 9.",
                        "error_code": "duplicate_entry",
                        "status_code": 409,
                    },
                )
            return httpx.Response(
                200,
                json={
                    "ok": True,
                    "record": _sample_record(
                        60, payload["name"], payload["episode_watching_now"]
                    ),
                },
            )

        if action == "update":
            if payload.get("expectedName") != "Dandadan":
                return httpx.Response(
                    200,
                    json={
                        "ok": False,
                        "error": "Row 59 holds 'Dandadan', expected 'Wrong'.",
                        "error_code": "optimistic_lock_conflict",
                        "status_code": 409,
                    },
                )
            return httpx.Response(
                200,
                json={"ok": True, "record": _sample_record(59, "Dandadan", 3)},
            )

        if action == "enrich":
            rec = _sample_record(int(payload["rowNumber"]), payload["expectedName"], 2)
            rec["catalogue_synopsis"] = payload["catalog_item"]["synopsis"]
            return httpx.Response(
                200,
                json={
                    "ok": True,
                    "record": rec,
                    "enriched_fields": ["catalogue_synopsis"],
                    "provider": "kitsu",
                    "matched_title": payload["catalog_item"]["title"],
                },
            )

        if action == "delete":
            return httpx.Response(
                200,
                json={
                    "ok": True,
                    "row_number": payload["rowNumber"],
                    "cleared_name": payload["expectedName"],
                    "cleared_columns": ["A", "C", "D", "E", "H", "I", "J", "K", "L", "M", "N", "O", "P"],
                    "message": "Cleared writable cells while preserving B, F, G formulas.",
                },
            )

        return httpx.Response(200, json={"ok": False, "error": f"Unknown action {action}"})

    return httpx.MockTransport(handler)


def test_apps_script_gateway_follows_302_redirects_and_crud() -> None:
    captured: List[Dict[str, Any]] = []
    client = httpx.Client(transport=_mock_apps_script_transport(captured), follow_redirects=True)
    gw = AppsScriptGateway(
        web_app_url="https://script.google.com/macros/s/AKfycbTestDeployId/exec",
        client=client,
    )
    settings = Settings(
        apps_script_web_app_url="https://script.google.com/macros/s/AKfycbTestDeployId/exec",
        storage_backend="apps_script",
    )
    repo = AppsScriptAnimeRepository(gateway=gw, settings=settings)

    health = repo.diagnose_health()
    assert health.status == "healthy"
    assert health.sheet.connected is True
    assert captured[0]["method"] == "GET"
    assert captured[0]["params"]["mode"] == "json"
    assert captured[0]["params"]["action"] == "diagnostics"

    boot = repo.bootstrap()
    assert len(boot.records) == 1
    assert boot.records[0].row_number == 59

    created = repo.create(
        AnimeCreateRequest(
            name="Sakamoto Days",
            status=AnimeStatus.ONGOING,
            episode_watching_now=1,
            episodes_in_season=12,
        )
    )
    assert created.row_number == 60
    assert created.name == "Sakamoto Days"

    # Duplicate error mapped from Apps Script JSON
    with pytest.raises(DuplicateEntryError):
        repo.create(
            AnimeCreateRequest(
                name="Existing Show",
                status=AnimeStatus.PLAN_TO_WATCH,
                episode_watching_now=0,
                episodes_in_season=0,
            )
        )

    # Optimistic lock conflict mapped from Apps Script JSON
    with pytest.raises(OptimisticLockError):
        repo.patch(59, AnimePatchRequest(expected_name="Wrong", episode_delta=1))

    updated = repo.patch(59, AnimePatchRequest(expected_name="Dandadan", episode_delta=1))
    assert updated.episode_watching_now == 3

    deleted = repo.delete(59, "Dandadan")
    assert "B" not in deleted.cleared_columns
    assert "F" not in deleted.cleared_columns
    assert "G" not in deleted.cleared_columns

    # Local row guardrail refuses out-of-range row before calling Apps Script
    before_calls = len(captured)
    with pytest.raises(ValidationRuleError):
        repo.patch(8, AnimePatchRequest(expected_name="Header", episode_delta=1))
    assert len(captured) == before_calls


def test_apps_script_gateway_handles_non_json_login_and_html_errors() -> None:
    def login_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            headers={"Content-Type": "text/html; charset=utf-8"},
            text="<html><title>Sign in - Google Accounts</title><body>ServiceLogin</body></html>",
        )

    gw_login = AppsScriptGateway(
        "https://script.google.com/macros/s/test/exec",
        client=httpx.Client(transport=httpx.MockTransport(login_handler)),
    )
    with pytest.raises(ConfigurationError) as exc_login:
        gw_login.call_get("diagnostics")
    assert "Who has access: Anyone" in str(exc_login.value)

    def html_err_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            headers={"Content-Type": "text/html"},
            text="<!doctype html><html><body>Script function not found: doPost</body></html>",
        )

    gw_html = AppsScriptGateway(
        "https://script.google.com/macros/s/test/exec",
        client=httpx.Client(transport=httpx.MockTransport(html_err_handler)),
    )
    with pytest.raises(ConfigurationError) as exc_html:
        gw_html.call_post("bootstrap")
    assert "Script function not found" in str(exc_html.value)


def test_python_jinja_web_ui_and_api_with_apps_script_repo() -> None:
    captured: List[Dict[str, Any]] = []
    client_http = httpx.Client(transport=_mock_apps_script_transport(captured), follow_redirects=True)
    exec_url = "https://script.google.com/macros/s/AKfycbTestDeployId/exec"
    settings = Settings(
        apps_script_web_app_url=exec_url,
        storage_backend="apps_script",
        bootstrap_cache_ttl_seconds=15,
    )
    gw = AppsScriptGateway(exec_url, client=client_http)
    repo = AppsScriptAnimeRepository(gateway=gw, settings=settings)

    registry = MediaDomainRegistry()
    registry.register(
        info=DomainInfo(
            id="anime",
            label="Anime",
            status="active",
            description="Anime tracker",
            catalog_provider="kitsu",
            storage_target="Google Apps Script /exec (Anime Watchlist)",
        ),
        repository=repo,
        catalog_provider=None,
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
        catalog_provider=TMDBCatalogProvider(),
    )
    service = MediaTrackerService(registry=registry, cache_ttl_seconds=15)

    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_tracker_service] = lambda: service

    tc = TestClient(app)

    # Python Jinja2 UI renders at /
    home = tc.get("/")
    assert home.status_code == 200
    assert "text/html" in home.headers["content-type"]
    assert "ANIME TRACKER" in home.text
    assert "swipe-back-indicator" in home.text
    assert "/static/app.js" in home.text

    # Static assets served cleanly
    js = tc.get("/static/app.js")
    assert js.status_code == 200
    assert "setupEdgeSwipeBack" in js.text

    css = tc.get("/static/styles.css")
    assert css.status_code == 200

    # API routes flow through AppsScriptAnimeRepository + cache invalidation
    b1 = tc.get("/api/v1/anime/bootstrap")
    assert b1.status_code == 200
    assert b1.json()["cached"] is False

    b2 = tc.get("/api/v1/anime/bootstrap")
    assert b2.status_code == 200
    assert b2.json()["cached"] is True

    # Write invalidates cache
    patch_res = tc.patch("/api/v1/anime/59", json={"expected_name": "Dandadan", "episode_delta": 1})
    assert patch_res.status_code == 200
    assert patch_res.json()["episode_watching_now"] == 3

    b3 = tc.get("/api/v1/anime/bootstrap")
    assert b3.status_code == 200
    assert b3.json()["cached"] is False


def test_apps_script_bridge_actions_guardrails_and_error_edge_cases() -> None:
    captured: List[Dict[str, Any]] = []
    client = httpx.Client(transport=_mock_apps_script_transport(captured), follow_redirects=True)
    gw = AppsScriptGateway("https://script.google.com/macros/s/AKfycbTestDeployId/exec", client=client)
    settings = Settings(
        apps_script_web_app_url="https://script.google.com/macros/s/AKfycbTestDeployId/exec",
        storage_backend="apps_script",
    )
    repo = AppsScriptAnimeRepository(gateway=gw, settings=settings)

    # Read actions (getData, getStats, getById, searchKitsu)
    assert gw.call_get("getData")["ok"] is True
    assert gw.call_post("getStats")["total_records"] == 1
    assert gw.call_post("getById", {"rowNumber": 59})["record"]["name"] == "Dandadan"
    assert gw.call_post("searchKitsu", {"q": "Frieren"})["results"][0]["external_id"] == "46231"

    # Enrich action passes catalog item and preserves protected columns
    enriched = repo.enrich(
        59,
        "Dandadan",
        CatalogItem(
            external_id="123",
            provider="kitsu",
            domain="anime",
            title="Dandadan",
            synopsis="Updated synopsis from Kitsu.",
        ),
        "kitsu",
    )
    assert enriched.enriched_fields == ["catalogue_synopsis"]
    assert enriched.record.catalogue_synopsis == "Updated synopsis from Kitsu."

    # Guardrails block invalid row bounds & episode rules BEFORE calling Apps Script
    calls_before = len(captured)
    with pytest.raises(ValidationRuleError):
        repo.patch(78, AnimePatchRequest(expected_name="Out of Bounds", episode_delta=1))
    with pytest.raises(ValidationRuleError):
        repo.patch(
            59,
            AnimePatchRequest(
                expected_name="Dandadan",
                status=AnimeStatus.ONGOING,
                episode_watching_now=13,
                episodes_in_season=12,
            ),
        )
    with pytest.raises(ValidationRuleError):
        repo.patch(
            59,
            AnimePatchRequest(
                expected_name="Dandadan",
                status=AnimeStatus.ONGOING,
                episodes_in_season=0,
            ),
        )
    assert len(captured) == calls_before

    # /dev URL hint, non-JSON payload, timeout, and structured Apps Script error mapping
    def dev_html_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(200, headers={"Content-Type": "text/html"}, text="<html>dev</html>")

    gw_dev = AppsScriptGateway(
        "https://script.google.com/macros/s/test/dev",
        client=httpx.Client(transport=httpx.MockTransport(dev_html_handler)),
    )
    with pytest.raises(ConfigurationError) as exc_dev:
        gw_dev.call_get("diagnostics")
    assert "/exec" in str(exc_dev.value)

    def plain_text_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(500, headers={"Content-Type": "text/plain"}, text="Internal Error")

    gw_txt = AppsScriptGateway(
        "https://script.google.com/macros/s/test/exec",
        client=httpx.Client(transport=httpx.MockTransport(plain_text_handler)),
    )
    with pytest.raises(ConfigurationError):
        gw_txt.call_post("bootstrap")

    def protected_err_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "ok": False,
                "error": "Refused write to protected column 'B'.",
                "error_code": "protected_cell_violation",
            },
        )

    gw_prot = AppsScriptGateway(
        "https://script.google.com/macros/s/test/exec",
        client=httpx.Client(transport=httpx.MockTransport(protected_err_handler)),
    )
    with pytest.raises(ProtectedCellError):
        gw_prot.call_post("update", {"rowNumber": 59})

    def capacity_err_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"ok": False, "error": "All 69 slots are full.", "error_code": "sheet_capacity_full"},
        )

    gw_cap = AppsScriptGateway(
        "https://script.google.com/macros/s/test/exec",
        client=httpx.Client(transport=httpx.MockTransport(capacity_err_handler)),
    )
    with pytest.raises(SheetCapacityError):
        gw_cap.call_post("add", {"name": "Overflow"})

    def missing_record_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"ok": True})

    repo_bad = AppsScriptAnimeRepository(
        gateway=AppsScriptGateway(
            "https://script.google.com/macros/s/test/exec",
            client=httpx.Client(transport=httpx.MockTransport(missing_record_handler)),
        ),
        settings=settings,
    )
    with pytest.raises(ConfigurationError):
        repo_bad.create(AnimeCreateRequest(name="Test", status=AnimeStatus.PLAN_TO_WATCH))
