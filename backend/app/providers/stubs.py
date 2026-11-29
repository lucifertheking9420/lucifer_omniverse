"""Future metadata adapter stubs demonstrating Omniverse extensibility."""

from typing import List

from app.core.exceptions import DomainNotImplementedError
from app.providers.base import MediaCatalogProvider
from app.schemas.catalog import CatalogItem


class TMDBCatalogProvider(MediaCatalogProvider):
    """Scaffold adapter for Movies via The Movie Database (TMDB)."""

    provider_name = "tmdb"
    domain = "movies"

    def __init__(self, api_key: str = "") -> None:
        self._api_key = api_key

    async def search(self, query: str, limit: int = 10) -> List[CatalogItem]:
        raise DomainNotImplementedError(
            "Movies domain (TMDB) is registered in Omniverse and coming soon."
        )

    async def get_by_id(self, external_id: str) -> CatalogItem:
        raise DomainNotImplementedError(
            "Movies domain (TMDB) is registered in Omniverse and coming soon."
        )


class MALCatalogProvider(MediaCatalogProvider):
    """Scaffold adapter for MyAnimeList API v2."""

    provider_name = "mal"
    domain = "anime"

    def __init__(self, client_id: str = "") -> None:
        self._client_id = client_id

    async def search(self, query: str, limit: int = 10) -> List[CatalogItem]:
        raise DomainNotImplementedError(
            "MyAnimeList adapter is scaffolded; configure MAL_CLIENT_ID and implement v2 mapping."
        )

    async def get_by_id(self, external_id: str) -> CatalogItem:
        raise DomainNotImplementedError(
            "MyAnimeList adapter is scaffolded; configure MAL_CLIENT_ID and implement v2 mapping."
        )
