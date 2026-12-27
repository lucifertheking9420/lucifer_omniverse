"""Unit tests for AnikotoStreamProvider, StreamProviderService, Watch API, and Watch Player UI."""

import base64
import json
from typing import Any, Dict, List

import httpx
import pytest
from cryptography.hazmat.primitives import padding
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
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


_MASTER_M3U8 = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1970736\nindex-f1-v1-a1.m3u8\n"


def _encrypt_megaplay_payload(obj: Dict[str, Any]) -> str:
    raw = json.dumps(obj).encode("utf-8")
    padder = padding.PKCS7(128).padder()
    padded = padder.update(raw) + padder.finalize()
    key = b"i?LMTAx0Q6,:}50U".ljust(32, b"\x00")[:32]
    iv = b"W0;27ToaUpl_P%'c".ljust(16, b"\x00")[:16]
    enc = Cipher(algorithms.AES(key), modes.CBC(iv)).encryptor()
    ct = enc.update(padded) + enc.finalize()
    return base64.urlsafe_b64encode(ct).decode("ascii").rstrip("=")


def _mock_anikoto_transport(
    call_log: List[str],
    *,
    fail_all: bool = False,
    s1_dead_410: bool = False,
) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        call_log.append(url)
        if fail_all:
            return httpx.Response(503, text="Upstream unavailable")

        if request.url.host == "anikoto.cz":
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

        # Mock MegaPlay embed + encrypted getSources + CDN probe
        if request.url.host == "megaplay.buzz":
            if request.url.path.startswith("/stream/s-2/"):
                return httpx.Response(200, text='<div id="megaplay-player" data-id="2223"></div>')
            if request.url.path == "/stream/getSources":
                enc_token = _encrypt_megaplay_payload(
                    {"file": "https://cdn.megaplay.example/sub/master.m3u8"}
                )
                return httpx.Response(
                    200,
                    json={
                        "enc": enc_token,
                        "tracks": [
                            {
                                "file": "https://cdn.megaplay.example/sub/eng.vtt",
                                "label": "English",
                                "default": True,
                            }
                        ],
                    },
                )

        if request.url.host == "cdn.megaplay.example":
            # Verify Referer + Origin headers are sent during stream probe
            if request.headers.get("referer") == "https://megaplay.buzz/" and (
                request.headers.get("origin") == "https://megaplay.buzz"
            ):
                return httpx.Response(200, text=_MASTER_M3U8)
            return httpx.Response(403, text="Forbidden")

        if request.url.host == "cdn.example.com" and s1_dead_410:
            return httpx.Response(410, text="Gone")

        if request.url.host == "backup-embed.example.com":
            return httpx.Response(200, text="<html><body>Embed OK</body></html>")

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

    # SUB resolve: Server 1 (direct HLS), Server 2 (extracted HLS from encrypted embed), Server 3 (Embed)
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
    assert sub_res.servers[1].playback_mode == "hls"
    assert sub_res.servers[1].stream_url == "https://cdn.megaplay.example/sub/master.m3u8"
    assert sub_res.servers[1].requires_proxy is True
    assert sub_res.servers[1].referer == "https://megaplay.buzz/"
    assert sub_res.servers[2].playback_mode == "embed"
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
    assert "brand-home-btn" in html_res.text
    assert "hls.min.js" in html_res.text

    js_res = tc.get("/static/app.js")
    assert js_res.status_code == 200
    assert "openWatchPlayer" in js_res.text
    assert "switchWatchServer" in js_res.text
    assert "seekRelative" in js_res.text
    assert "goHome" in js_res.text
    assert "PlayerGestures" in js_res.text
    assert "PlayerPlugins" in js_res.text
    assert "PlayerOverlayTimer" in js_res.text
    assert "PlayerFullscreen" in js_res.text
    assert "SmartAutoNextPlugin" in js_res.text
    assert "CONTROLS_HIDE_DELAY_MS = 3500" in js_res.text
    assert "LOCK_HINT_HIDE_DELAY_MS = 3000" in js_res.text
    assert "player-stage-inner" in js_res.text
    assert "player-gesture-layer" in js_res.text
    assert "getHorizontalAxisRatio" in js_res.text
    assert "tap-zone-center" in js_res.text
    assert "episode-grid" in js_res.text
    # Strict iframe sandbox excludes allow-popups and allow-top-navigation
    assert 'sandbox="allow-scripts allow-same-origin allow-forms allow-presentation"' in js_res.text
    assert "allow-popups" not in js_res.text
    assert "allow-top-navigation" not in js_res.text
    assert "Popup Block: ON" in js_res.text

    css_res = tc.get("/static/styles.css")
    assert css_res.status_code == 200
    assert ".player-stage.controls-hidden" in css_res.text
    assert ".player-stage.is-css-fullscreen" in css_res.text
    assert ".player-stage.is-css-landscape" in css_res.text
    assert ".player-stage-inner" in css_res.text
    assert ".player-stage.is-css-landscape .player-stage-inner" in css_res.text
    assert "body.watch-fs-lock" in css_res.text
    assert "body.watch-fs-lock .header-bar" in css_res.text
    assert ".player-gesture-layer" in css_res.text
    assert ".episode-grid" in css_res.text
    assert "@media (max-width: 639px)" in css_res.text


@pytest.mark.asyncio
async def test_server_prevalidation_promotes_healthy_hls_over_dead_embed() -> None:
    calls: List[str] = []

    def transport_with_dead_s1(request: httpx.Request) -> httpx.Response:
        if request.url.host == "anikoto.cz" and request.url.path == "/ajax/server":
            if request.url.params.get("get") == "sub-link-1":
                return httpx.Response(
                    200,
                    json={"status": 200, "result": {"url": "https://dead-embed.example/ep1"}},
                )
        if request.url.host == "dead-embed.example":
            return httpx.Response(410, text="Gone")
        return _mock_anikoto_transport(calls).handler(request)

    anikoto = AnikotoStreamProvider(
        base_url="https://anikoto.cz",
        client=httpx.AsyncClient(transport=httpx.MockTransport(transport_with_dead_s1)),
    )
    res = await anikoto.resolve_episode("sakamoto-days-sfdxz", 1, audio_type="sub")
    # Healthy HLS Server (Vidstream-2) is promoted to Server 1 (Primary), dead 410 server is ranked last
    assert res.servers[0].healthy is True
    assert res.servers[0].playback_mode == "hls"
    assert res.servers[0].provider_server_name == "Vidstream-2"
    dead_servers = [s for s in res.servers if not s.healthy]
    assert len(dead_servers) == 1
    assert dead_servers[0].health_note == "Embed returned HTTP 410"


@pytest.mark.asyncio
async def test_hianime_secondary_adapter_and_first_resolved_race() -> None:
    import asyncio
    import base64

    from app.providers.hianime import HiAnimeStreamProvider

    b64_embed = base64.b64encode(b"https://zokoanime.video/stream/anime/103956/sub").decode()
    search_html = """
    <div class="flw-item flw-item-big">
      <div class="film-poster">
        <div class="tick-item tick-sub">8</div>
        <img src="https://hianime.lu/storage/media/overflow.webp" class="film-poster-img">
        <a href="https://hianime.lu/watch/overflow-uncensored-9744"
           class="film-poster-ahref" data-id="9744"></a>
      </div>
      <div class="film-detail">
        <h3 class="film-name">
          <a href="https://hianime.lu/overflow-uncensored-9744"
             data-jname="Overflow">Overflow (Uncensored)</a>
        </h3>
      </div>
    </div>
    """
    detail_html = (
        '<meta name="hi-anime-id" content="9744">'
        '<meta property="og:image" content="https://hianime.lu/storage/media/overflow.webp">'
        '<h2 class="film-name">Overflow (Uncensored)</h2>'
    )
    ep_html = '<a title="Episode 1" class="ssl-item ep-item" data-number="1" data-id="140521"></a>'
    srv_html = (
        '<div class="item server-item" data-type="sub" '
        f'data-server-name="ZokoAnime" data-hash="{b64_embed}"></div>'
    )

    def _hi_handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/search":
            return httpx.Response(200, text=search_html)
        if req.url.path == "/overflow-uncensored-9744":
            return httpx.Response(200, text=detail_html)
        if req.url.path == "/api/theme/episode/list/9744":
            return httpx.Response(200, json={"status": True, "html": ep_html})
        if req.url.path == "/api/theme/episode/servers":
            return httpx.Response(200, json={"status": True, "html": srv_html})
        return httpx.Response(404)

    secondary = HiAnimeStreamProvider(
        base_url="https://hianime.lu",
        client=httpx.AsyncClient(transport=httpx.MockTransport(_hi_handler)),
    )
    hits = await secondary.search("overflow", limit=5)
    assert len(hits) == 1
    assert hits[0].slug == "hianime:overflow-uncensored-9744"
    res = await secondary.resolve_episode("https://hianime.lu/overflow-uncensored-9744", 1, audio_type="sub")
    assert res.total_episodes == 1
    assert res.servers[0].embed_url == "https://zokoanime.video/stream/anime/103956/sub"
    assert res.servers[0].provider_server_name == "Stream 1"
    assert "hianime" not in res.servers[0].server_label.lower()
    assert "hianime" not in res.servers[0].provider_server_name.lower()

    # Race pool: fast secondary wins even if primary stalls or errors
    class _SlowFailingPrimary(AnikotoStreamProvider):
        async def search(self, query: str, limit: int = 10):
            await asyncio.sleep(0.5)
            raise RuntimeError("primary down")

    svc = StreamProviderService(
        primary_provider=_SlowFailingPrimary(base_url="https://anikoto.cz"),
        secondary_providers=[secondary],
        cache_ttl_seconds=0,
        race_timeout_seconds=3.0,
    )
    race_res = await svc.search("overflow", limit=5)
    assert len(race_res.results) == 1
    assert race_res.results[0].slug == "hianime:overflow-uncensored-9744"
    assert race_res.watch_provider_error is None


def test_proxy_forwards_origin_and_referer_and_rewrites_m3u8(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.api.v1 import watch as watch_module

    captured_headers: Dict[str, str] = {}

    class _FakeResp:
        status_code = 200
        url = "https://cdn.megaplay.example/sub/master.m3u8"
        text = _MASTER_M3U8
        content = _MASTER_M3U8.encode("utf-8")
        headers = {"content-type": "application/vnd.apple.mpegurl"}

    class _FakeAsyncClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> "_FakeAsyncClient":
            return self

        async def __aexit__(self, *args: Any) -> None:
            return None

        async def get(self, url: str, headers: Dict[str, str]) -> _FakeResp:
            captured_headers.update(headers)
            return _FakeResp()

    monkeypatch.setattr(watch_module.httpx, "AsyncClient", _FakeAsyncClient)
    monkeypatch.setattr(watch_module, "_validate_public_https_url", lambda u: u)

    app = create_app(Settings())
    tc = TestClient(app)
    resp = tc.get(
        "/api/v1/watch/proxy",
        params={
            "url": "https://cdn.megaplay.example/sub/master.m3u8",
            "referer": "https://megaplay.buzz/",
        },
    )
    assert resp.status_code == 200
    assert captured_headers["Referer"] == "https://megaplay.buzz/"
    assert captured_headers["Origin"] == "https://megaplay.buzz"
    expected_prefix = (
        "/api/v1/watch/proxy?url=https%3A%2F%2Fcdn.megaplay.example%2Fsub%2Findex-f1-v1-a1.m3u8"
    )
    assert expected_prefix in resp.text
    assert "referer=https%3A%2F%2Fmegaplay.buzz%2F" in resp.text
