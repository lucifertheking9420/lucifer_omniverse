"""Abstract external metadata catalog provider interface."""

from abc import ABC, abstractmethod
from typing import List

from app.schemas.catalog import CatalogItem


class MediaCatalogProvider(ABC):
    """Plug-and-play external metadata provider (Kitsu, TMDB, MAL, etc.)."""

    provider_name: str
    domain: str

    @abstractmethod
    async def search(self, query: str, limit: int = 10) -> List[CatalogItem]:
        """Search external catalog and normalize into CatalogItem records."""
        ...

    @abstractmethod
    async def get_by_id(self, external_id: str) -> CatalogItem:
        """Fetch a single item by provider external ID."""
        ...
