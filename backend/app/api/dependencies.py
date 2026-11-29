"""FastAPI dependency wiring for services, repositories, and providers."""

from functools import lru_cache

from fastapi import Depends

from app.core.config import Settings, get_settings
from app.providers.kitsu import KitsuCatalogProvider
from app.providers.stubs import TMDBCatalogProvider
from app.repositories.anime_sheets_repo import GoogleSheetsAnimeRepository
from app.repositories.sheets_gateway import GSpreadSheetGateway
from app.schemas.catalog import DomainInfo
from app.services.tracker_service import MediaDomainRegistry, MediaTrackerService


@lru_cache
def _build_default_service(
    spreadsheet_id: str,
    anime_tab: str,
    creds_path: str,
    creds_b64: str,
    creds_json: str,
    cache_ttl: int,
    kitsu_url: str,
    catalog_timeout: float,
    tmdb_key: str,
) -> MediaTrackerService:
    settings = get_settings()
    gateway = GSpreadSheetGateway(settings)
    anime_repo = GoogleSheetsAnimeRepository(gateway=gateway, settings=settings)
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
            description="Seasonal anime tracker synced with Google Sheets & Kitsu metadata.",
            catalog_provider="kitsu",
            storage_target=f"Google Sheets ({anime_tab})",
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
        creds_path=settings.google_application_credentials,
        creds_b64=settings.google_service_account_base64,
        creds_json=settings.google_service_account_json,
        cache_ttl=settings.bootstrap_cache_ttl_seconds,
        kitsu_url=settings.kitsu_api_base_url,
        catalog_timeout=settings.catalog_http_timeout_seconds,
        tmdb_key=settings.tmdb_api_key,
    )
