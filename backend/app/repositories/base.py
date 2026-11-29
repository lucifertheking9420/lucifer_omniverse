"""Repository abstractions for Omniverse storage adapters."""

from abc import ABC, abstractmethod
from typing import Any, Dict, List, Protocol

from app.schemas.anime import (
    AnimeBootstrapResponse,
    AnimeCreateRequest,
    AnimeEnrichResponse,
    AnimePatchRequest,
    AnimeRecord,
    DeleteResponse,
)
from app.schemas.catalog import CatalogItem
from app.schemas.health import HealthResponse


class SheetGateway(Protocol):
    """Minimal Google Sheets worksheet gateway for dependency injection & testing."""

    def batch_get(
        self, ranges: List[str], value_render_option: str = "FORMATTED_VALUE"
    ) -> List[List[List[Any]]]:
        """Fetch multiple A1 ranges in one API request."""
        ...

    def batch_update(
        self, data: List[Dict[str, Any]], value_input_option: str = "USER_ENTERED"
    ) -> None:
        """Update specific A1 cell ranges."""
        ...

    def batch_clear(self, ranges: List[str]) -> None:
        """Clear contents of specific A1 ranges without removing rows."""
        ...


class MediaRepository(ABC):
    """Abstract repository interface for any Omniverse media domain."""

    domain: str

    @abstractmethod
    def bootstrap(self) -> AnimeBootstrapResponse:
        ...

    @abstractmethod
    def create(self, payload: AnimeCreateRequest) -> AnimeRecord:
        ...

    @abstractmethod
    def patch(self, row_number: int, payload: AnimePatchRequest) -> AnimeRecord:
        ...

    @abstractmethod
    def delete(self, row_number: int, expected_name: str) -> DeleteResponse:
        ...

    @abstractmethod
    def enrich(
        self,
        row_number: int,
        expected_name: str,
        item: CatalogItem,
        provider_name: str,
    ) -> AnimeEnrichResponse:
        ...

    @abstractmethod
    def diagnose_health(self) -> HealthResponse:
        ...
