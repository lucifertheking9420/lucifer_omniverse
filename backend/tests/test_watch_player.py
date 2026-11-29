"""Unit tests for AnikotoStreamProvider, StreamProviderService, Watch API, and Watch Player UI."""

import json
from typing import Any, Dict, List

import httpx
import pytest
from fastapi.testclient import TestClient

from app.api.dependencies import get_stream_service, get_tracker_service
from app.core.config import Settings, get_settings
from app.core.exceptions import CatalogProviderError
from app.main import create_app
from app.providers.anikoto import AnikotoStreamProvider
from app.providers.kitsu import KitsuCatalogProvider
from app.repositories.apps_script_gateway import AppsScriptGateway
from app.repositories.apps_script_repo import AppsScriptAnimeRepository
from app.schemas.catalog import DomainInfo
from app.services.stream_service import StreamProviderService
from app.services.tracker_service import MediaDomainRegistry, MediaTrackerService
from tests.test_apps_script_bridge import _mock_apps_script_transport

_FILTER_HTML = """
<div id="list-items" class="ani items">
  <div class="item">
    <div class="inner">
      <div class="ani poster tip" data-tip="7498">
        <a href="https://anikoto.cz/watch/sakamoto-days-sfdxz/ep-1">
          <img src="https://cdn.anipixcdn.co/thumbnail/sakamoto.jpg" alt="Sakamoto Days" />
          <div class="meta"><div class="inner"><div class="left">
            <span class="ep-status sub"><span>11</span></span>
            <span class="ep-status dub"><span>11</span></span>
            <span class="ep-status total"><span>11</span></span>
          </div></div></div>
        </a>
      </div>
      <div class="info">
        <div class="b1">
          <a class="name d-title"
             href="https://anikoto.cz/watch/sakamoto-days-sfdxz/ep-1"
             data-jp="SAKAMOTO DAYS">Sakamoto Days</a>
          <div class="genre"><a href="/genre/action">Action</a>, <a href="/genre/comedy">Comedy</a></div>
        </div>
        <div class="meta"><div class="m-item rated"><span>7.71</span></div></div>
      </div>
    </div>
  </div>
</div>
"""

_WATCH_PAGE_HTML = """
<html>
<head>
  <meta property="og:title" content="Watch Free! Sakamoto Days Online in HD - Anikoto" />
  <meta property="og:image" content="https://cdn.anipixcdn.co/thumbnail/sakamoto.jpg" />
</head>
<body>
  <div id="watch-main" data-id="7498" data-url="https://anikoto.cz/watch/sakamoto-days-sfdxz">
    <h1 class="title">Sakamoto Days</h1>
  </div>
</body>
</html>
"""

_EPISODE_LIST_HTML = """
<div class="episodes name">
  <ul class="ep-range" data-range="001-002">
    <li>
      <a href="#" data-id="114952" data-num="1" data-sub="1" data-dub="1" data-ids="tok-ep1"><b>1</b></a>
    </li>
    <li>
      <a href="#" data-id="114953" data-num="2" data-sub="1" data-dub="1" data-ids="tok-ep2"><b>2</b></a>
    </li>
  </ul>
</div>
"""

_SERVER_LIST_HTML = """
<div class="servers">
  <div class="type" data-type="sub">
    <ul>
      <li data-ep-id="114952" data-sv-id="323" data-link-id="sub-link-1">HD-1</li>
      <li data-ep-id="114952" data-sv-id="e54" data-link-id="sub-link-2">Vidstream-2</li>
      <li data-ep-id="114952" data-sv-id="1a7" data-link-id="sub-link-3">Vidstream-1</li>
    </ul>
  </div>
  <div class="type" data-type="dub">
    <ul>
      <li data-ep-id="114952" data-sv-id="901" data-link-id="dub-link-1">HD-1 Dub</li>
      <li data-ep-id="114952" data-sv-id="902" data-link-id="dub-link-2">Vidstream Dub</li>
    </ul>
  </div>
</div>
"""


def _mock_anikoto_transport(call_log: List[str], *, fail_all: bool = False) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        call_log.append(url)
        if fail_all:
            return httpx.Response(503, text="Upstream unavailable")

        if "/filter" in request.url.path:
            return httpx.Response(200, text=_FILTER_HTML)
        if request.url.path.startswith("/watch/"):
            return httpx.Response(200, text=_WATCH_PAGE_HTML)
        if "/ajax/episode/list/" in request.url.path:
            return httpx.Response(200, json={"status": 200, "result": _EPISODE_LIST_HTML})
        if request.url.path == "/ajax/server/list":
            return httpx.Response(200, json={"status": 200, "result": _SERVER_LIST_HTML})
        if request.url.path == "/ajax/server":
            link_id = request.url.params.get("get", "")
            if link_id == "sub-link-1":
                return httpx.Response(
                    200,
                    json={
                        "status": 200,
                        "result": {
                            "url": "https://cdn.example.com/sakamoto/ep1/master.m3u8",
                            "tracks": [
                                {
                                    "file": "https://cdn.example.com/sakamoto/ep1/eng.vtt",
                                    "label": "English",
                                    "default": True,
                                }
                            ],
                            "skip_data": {"intro": [90, 180], "outro": [1320, 1410]},
                        },
                    },
                )
            if link_id == "sub-link-2":
                return httpx.Response(
                    200,
                    json={
                        "status": 200,
                        "result": {"url": "https://megaplay.buzz/stream/s-2/131796/sub?s=tcdn"},
                    },
                )
            if link_id == "sub-link-3":
                return httpx.Response(
                    200,
                    json={
                        "status": 200,
                        "result": {"url": "https://backup-embed.example.com/embed/3"},
                    },
                )
            if link_id == "dub-link-1":
                return httpx.Response(
                    200,
                    json={
                        "status": 200,
                        "result": {"url": "https://cdn.example.com/sakamoto/ep1-dub/master.m3u8"},
                    },
                )
            if link_id == "dub-link-2":
                return httpx.Response(
                    200,
                    json={
                        "status": 200,
                        "result": {"url": "https://megaplay.buzz/stream/s-2/131796/dub"},
                    },
                )
        return httpx.Response(404, text="Not found")

    return httpx.MockTransport(handler)


def _mock_kitsu_transport() -> httpx.MockTransport:
    payload = {
        "data": [
            {
                "id": "99001",
                "type": "anime",
                "attributes": {
                    "slug": "sakamoto-days",
                    "canonicalTitle": "Sakamoto Days",
                    "titles": {"en": "Sakamoto Days", "en_jp": "SAKAMOTO DAYS"},
                    "synopsis": "Legendary hitman Taro Sakamoto runs a convenience store.",
                    "startDate": "2025-01-11",
                    "episodeCount": 11,
                    "status": "current",
                    "averageRating": "84.0",
                    "posterImage": {"large": "https://media.kitsu.app/sakamoto.jpg"},
                },
                "relationships": {"genres": {"data": [{"type": "genres", "id": "1"}]}},
            }
        ],
        "included": [{"type": "genres", "id": "1", "attributes": {"name": "Action"}}],
    }

    def handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=json.dumps(payload))

    return httpx.MockTransport(handler)


@pytest.mark.asyncio
async def test_anikoto_provider_resolves_servers_sub_dub_and_cache() -> None:
    calls: List[str] = []
    anikoto = AnikotoStreamProvider(
        base_url="https://anikoto.cz",
        client=httpx.AsyncClient(transport=_mock_anikoto_transport(calls)),
    )
    kitsu = KitsuCatalogProvider(client=httpx.AsyncClient(transport=_mock_kitsu_transport()))
    service = StreamProviderService(
        primary_provider=anikoto,
        metadata_provider=kitsu,
        cache_ttl_seconds=300,
    )

    search_res = await service.search("Sakamoto Days", limit=5)
    assert search_res.provider == "anikoto"
    assert len(search_res.results) == 1
    first = search_res.results[0]
    assert first.slug == "sakamoto-days-sfdxz"
    assert first.watch_available is True
    assert first.dub_available is True
    assert "convenience store" in first.synopsis

    # SUB resolve: Server 1 (HLS + VTT), Server 2 (Embed), Server 3 (Embed)
    sub_res = await service.resolve_episode(
        title="Sakamoto Days", episode=1, audio_type="sub"
    )
    assert sub_res.cached is False
    assert sub_res.available_audio_types == ["sub", "dub"]
    assert [s.server_label for s in sub_res.servers] == [
        "Server 1 (Primary)",
        "Server 2",
        "Server 3",
    ]
    assert sub_res.servers[0].playback_mode == "hls"
    assert sub_res.servers[0].subtitles[0].label == "English"
    assert sub_res.servers[1].playback_mode == "embed"
    assert sub_res.intro == [90, 180]

    # Cache hit on repeat call
    calls_before = len(calls)
    sub_cached = await service.resolve_episode(
        slug="sakamoto-days-sfdxz", episode=1, audio_type="sub"
    )
    assert sub_cached.cached is True
    assert len(calls) == calls_before

    # DUB resolve switches audio stream cleanly
    dub_res = await service.resolve_episode(
        slug="sakamoto-days-sfdxz", episode=1, audio_type="dub"
    )
    assert dub_res.audio_type == "dub"
    assert dub_res.servers[0].provider_server_name == "HD-1 Dub"
    assert dub_res.servers[0].playback_mode == "hls"


@pytest.mark.asyncio
async def test_stream_service_graceful_fallback_when_anikoto_unreachable() -> None:
    calls: List[str] = []
    failing_anikoto = AnikotoStreamProvider(
        base_url="https://anikoto.cz",
        client=httpx.AsyncClient(transport=_mock_anikoto_transport(calls, fail_all=True)),
    )
    kitsu = KitsuCatalogProvider(client=httpx.AsyncClient(transport=_mock_kitsu_transport()))
    service = StreamProviderService(
        primary_provider=failing_anikoto,
        metadata_provider=kitsu,
        cache_ttl_seconds=300,
    )

    # Search gracefully falls back to Kitsu metadata and reports watch_provider_error
    res = await service.search("Sakamoto Days", limit=5)
    assert res.watch_provider_error is not None
    assert len(res.results) == 1
    assert res.results[0].provider == "kitsu"
    assert res.results[0].watch_available is False

    # Resolving playback directly raises structured CatalogProviderError (502)
    with pytest.raises(CatalogProviderError):
        await service.resolve_episode(slug="sakamoto-days-sfdxz", episode=1)


def test_watch_api_quick_add_actions_proxy_ssrf_and_player_ui() -> None:
    captured_sheet_calls: List[Dict[str, Any]] = []
    exec_url = "https://script.google.com/macros/s/AKfycbTestDeployId/exec"
    settings = Settings(
        apps_script_web_app_url=exec_url,
        storage_backend="apps_script",
        bootstrap_cache_ttl_seconds=30,
    )
    gw = AppsScriptGateway(
        exec_url,
        client=httpx.Client(
            transport=_mock_apps_script_transport(captured_sheet_calls),
            follow_redirects=True,
        ),
    )
    repo = AppsScriptAnimeRepository(gateway=gw, settings=settings)
    kitsu = KitsuCatalogProvider(client=httpx.AsyncClient(transport=_mock_kitsu_transport()))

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
        catalog_provider=kitsu,
    )
    tracker_service = MediaTrackerService(registry=registry, cache_ttl_seconds=30)

    anikoto_calls: List[str] = []
    stream_service = StreamProviderService(
        primary_provider=AnikotoStreamProvider(
            base_url="https://anikoto.cz",
            client=httpx.AsyncClient(transport=_mock_anikoto_transport(anikoto_calls)),
        ),
        metadata_provider=kitsu,
        cache_ttl_seconds=300,
    )

    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_tracker_service] = lambda: tracker_service
    app.dependency_overrides[get_stream_service] = lambda: stream_service

    tc = TestClient(app)

    # 1. Watch search & resolve endpoints never touch Google Apps Script
    before_sheet = len(captured_sheet_calls)
    s_resp = tc.get("/api/v1/watch/search?q=Sakamoto%20Days")
    assert s_resp.status_code == 200
    assert s_resp.json()["results"][0]["slug"] == "sakamoto-days-sfdxz"

    r_resp = tc.get("/api/v1/watch/resolve?slug=sakamoto-days-sfdxz&episode=1&audio=sub")
    assert r_resp.status_code == 200
    assert len(r_resp.json()["servers"]) == 3
    assert len(captured_sheet_calls) == before_sheet

    # 2. SSRF guardrails on /api/v1/watch/proxy
    assert tc.get("/api/v1/watch/proxy?url=http://example.com/a.m3u8").status_code == 422
    assert tc.get("/api/v1/watch/proxy?url=https://127.0.0.1/secret.m3u8").status_code == 422
    assert tc.get("/api/v1/watch/proxy?url=https://localhost/test.vtt").status_code == 422

    # 3. Quick-add actions (Watch Later, Already Watched, Watch Now -> Ongoing) flow to Apps Script
    watch_later = tc.post(
        "/api/v1/anime",
        json={
            "name": "Sakamoto Days",
            "status": "Plan to Watch",
            "episode_watching_now": 0,
            "episodes_in_season": 0,
            "catalogue_poster_url": "https://cdn.anipixcdn.co/thumbnail/sakamoto.jpg",
        },
    )
    assert watch_later.status_code == 201
    assert watch_later.json()["row_number"] == 60

    already_watched = tc.post(
        "/api/v1/anime",
        json={
            "name": "Solo Leveling Season 2",
            "status": "Completed",
            "episode_watching_now": 13,
            "episodes_in_season": 13,
        },
    )
    assert already_watched.status_code == 201
    assert already_watched.json()["episode_watching_now"] == 13

    # 4. Web UI renders Watch Player drawer & controls cleanly
    html_res = tc.get("/")
    assert html_res.status_code == 200
    assert "watch-player-drawer" in html_res.text
    assert "hls.min.js" in html_res.text

    js_res = tc.get("/static/app.js")
    assert js_res.status_code == 200
    assert "openWatchPlayer" in js_res.text
    assert "switchWatchServer" in js_res.text
    assert "seekRelative" in js_res.text
