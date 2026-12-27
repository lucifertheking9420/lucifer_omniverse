"""FastAPI dependency wiring for services, repositories, and providers."""

from functools import lru_cache

from fastapi import Depends

from app.core.config import Settings, get_settings
from app.providers.anikoto import AnikotoStreamProvider
from app.providers.hianime import HiAnimeStreamProvider
from app.providers.kitsu import KitsuCatalogProvider
from app.providers.stubs import TMDBCatalogProvider
from app.repositories.anime_sheets_repo import GoogleSheetsAnimeRepository
from app.repositories.apps_script_gateway import AppsScriptGateway
from app.repositories.apps_script_repo import AppsScriptAnimeRepository
from app.repositories.base import MediaRepository
from app.repositories.sheets_gateway import GSpreadSheetGateway
from app.schemas.catalog import DomainInfo
from app.services.stream_service import StreamProviderService
from app.services.tracker_service import MediaDomainRegistry, MediaTrackerService


@lru_cache
def _build_default_service(
    spreadsheet_id: str,
    anime_tab: str,
    apps_script_url: str,
    apps_script_timeout: float,
    storage_backend: str,
    creds_path: str,
    creds_b64: str,
    creds_json: str,
    cache_ttl: int,
    kitsu_url: str,
    catalog_timeout: float,
    tmdb_key: str,
) -> MediaTrackerService:
    settings = get_settings()
    use_apps_script = storage_backend == "apps_script" or (
        storage_backend == "auto" and bool(apps_script_url.strip())
    )
    anime_repo: MediaRepository
    if use_apps_script:
        script_gw = AppsScriptGateway(
            web_app_url=apps_script_url,
            timeout_seconds=apps_script_timeout,
        )
        anime_repo = AppsScriptAnimeRepository(gateway=script_gw, settings=settings)
        storage_target = f"Google Apps Script /exec ({anime_tab})"
    else:
        gateway = GSpreadSheetGateway(settings)
        anime_repo = GoogleSheetsAnimeRepository(gateway=gateway, settings=settings)
        storage_target = f"Google Sheets ({anime_tab})"

    kitsu_provider = KitsuCatalogProvider(
        base_url=kitsu_url,
        timeout_seconds=catalog_timeout,
    )
    tmdb_provider = TMDBCatalogProvider(api_key=tmdb_key)

    registry = MediaDomainRegistry()
    registry.register(
        info=DomainInfo(
            id="anime",
            label="Anime",
            status="active",
            description="Seasonal anime tracker synced via Google Apps Script / Sheets & Kitsu metadata.",
            catalog_provider="kitsu",
            storage_target=storage_target,
        ),
        repository=anime_repo,
        catalog_provider=kitsu_provider,
    )
    registry.register(
        info=DomainInfo(
            id="movies",
            label="Movies",
            status="coming_soon",
            description="Movie watchlist & TMDB catalog integration (coming soon).",
            catalog_provider="tmdb",
            storage_target="Google Sheets (Movies Watchlist - planned)",
        ),
        repository=None,
        catalog_provider=tmdb_provider,
    )
    return MediaTrackerService(registry=registry, cache_ttl_seconds=cache_ttl)


def get_tracker_service(
    settings: Settings = Depends(get_settings),
) -> MediaTrackerService:
    """Return configured MediaTrackerService singleton."""
    return _build_default_service(
        spreadsheet_id=settings.google_spreadsheet_id,
        anime_tab=settings.anime_sheet_tab,
        apps_script_url=settings.apps_script_web_app_url,
        apps_script_timeout=settings.apps_script_timeout_seconds,
        storage_backend=settings.storage_backend,
        creds_path=settings.google_application_credentials,
        creds_b64=settings.google_service_account_base64,
        creds_json=settings.google_service_account_json,
        cache_ttl=settings.bootstrap_cache_ttl_seconds,
        kitsu_url=settings.kitsu_api_base_url,
        catalog_timeout=settings.catalog_http_timeout_seconds,
        tmdb_key=settings.tmdb_api_key,
    )


@lru_cache
def _build_stream_service(
    anikoto_url: str,
    hianime_url: str,
    stream_timeout: float,
    stream_cache_ttl: int,
    kitsu_url: str,
    catalog_timeout: float,
) -> StreamProviderService:
    primary = AnikotoStreamProvider(
        base_url=anikoto_url,
        timeout_seconds=stream_timeout,
    )
    secondary = HiAnimeStreamProvider(
        base_url=hianime_url,
        timeout_seconds=stream_timeout,
    )
    kitsu = KitsuCatalogProvider(
        base_url=kitsu_url,
        timeout_seconds=catalog_timeout,
    )
    return StreamProviderService(
        primary_provider=primary,
        secondary_providers=[secondary],
        metadata_provider=kitsu,
        cache_ttl_seconds=stream_cache_ttl,
        race_timeout_seconds=stream_timeout,
    )


def get_stream_service(
    settings: Settings = Depends(get_settings),
) -> StreamProviderService:
    """Return cached StreamProviderService singleton."""
    return _build_stream_service(
        anikoto_url=settings.anikoto_base_url,
        hianime_url=settings.hianime_base_url,
        stream_timeout=settings.stream_http_timeout_seconds,
        stream_cache_ttl=settings.stream_cache_ttl_seconds,
        kitsu_url=settings.kitsu_api_base_url,
        catalog_timeout=settings.catalog_http_timeout_seconds,
    )
