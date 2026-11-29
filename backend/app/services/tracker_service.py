"""Domain-agnostic Omniverse orchestration service with TTL cache & mutation lock."""

import asyncio
import time
from dataclasses import dataclass
from typing import Dict, List, Optional

from app.core.exceptions import CatalogProviderError, DomainNotImplementedError
from app.providers.base import MediaCatalogProvider
from app.repositories.base import MediaRepository
from app.schemas.anime import (
    AnimeBootstrapResponse,
    AnimeCreateRequest,
    AnimeEnrichRequest,
    AnimeEnrichResponse,
    AnimePatchRequest,
    AnimeRecord,
    DeleteResponse,
)
from app.schemas.catalog import CatalogSearchResponse, DomainInfo, DomainsResponse
from app.schemas.health import HealthResponse


@dataclass
class RegisteredDomain:
    info: DomainInfo
    repository: Optional[MediaRepository]
    catalog_provider: Optional[MediaCatalogProvider]


class MediaDomainRegistry:
    """Registry for Omniverse media domains (Anime active, Movies/TV/Books extensible)."""

    def __init__(self) -> None:
        self._domains: Dict[str, RegisteredDomain] = {}

    def register(
        self,
        info: DomainInfo,
        repository: Optional[MediaRepository] = None,
        catalog_provider: Optional[MediaCatalogProvider] = None,
    ) -> None:
        self._domains[info.id] = RegisteredDomain(
            info=info,
            repository=repository,
            catalog_provider=catalog_provider,
        )

    def get(self, domain_id: str) -> RegisteredDomain:
        entry = self._domains.get(domain_id.lower())
        if entry is None:
            raise DomainNotImplementedError(f"Unknown media domain '{domain_id}'.")
        return entry

    def list_domains(self) -> List[DomainInfo]:
        return [entry.info for entry in self._domains.values()]


class MediaTrackerService:
    """Coordinates domain repositories, catalog adapters, caching, and write locking."""

    def __init__(
        self,
        registry: MediaDomainRegistry,
        cache_ttl_seconds: int = 15,
    ) -> None:
        self._registry = registry
        self._cache_ttl = max(0, cache_ttl_seconds)
        self._write_lock = asyncio.Lock()
        self._bootstrap_cache: Dict[str, tuple[float, AnimeBootstrapResponse]] = {}

    def invalidate_cache(self, domain: Optional[str] = None) -> None:
        if domain is None:
            self._bootstrap_cache.clear()
        else:
            self._bootstrap_cache.pop(domain, None)

    def _get_repository(self, domain: str) -> MediaRepository:
        entry = self._registry.get(domain)
        if entry.repository is None or entry.info.status != "active":
            raise DomainNotImplementedError(
                f"Domain '{domain}' is registered as '{entry.info.status}' and has no active storage yet."
            )
        return entry.repository

    def _get_catalog_provider(self, domain: str) -> MediaCatalogProvider:
        entry = self._registry.get(domain)
        if entry.catalog_provider is None:
            raise DomainNotImplementedError(
                f"No catalog provider registered for domain '{domain}'."
            )
        return entry.catalog_provider

    def list_domains(self) -> DomainsResponse:
        return DomainsResponse(domains=self._registry.list_domains())

    async def health(self, domain: str = "anime") -> HealthResponse:
        repo = self._get_repository(domain)
        return await asyncio.to_thread(repo.diagnose_health)

    async def bootstrap(
        self, domain: str = "anime", *, bypass_cache: bool = False
    ) -> AnimeBootstrapResponse:
        repo = self._get_repository(domain)
        if not bypass_cache and self._cache_ttl > 0:
            cached_entry = self._bootstrap_cache.get(domain)
            if cached_entry is not None:
                expires_at, payload = cached_entry
                if time.monotonic() < expires_at:
                    return payload.model_copy(update={"cached": True})

        fresh = await asyncio.to_thread(repo.bootstrap)
        if self._cache_ttl > 0:
            self._bootstrap_cache[domain] = (
                time.monotonic() + self._cache_ttl,
                fresh,
            )
        return fresh

    async def create_record(
        self, payload: AnimeCreateRequest, domain: str = "anime"
    ) -> AnimeRecord:
        repo = self._get_repository(domain)
        async with self._write_lock:
            created = await asyncio.to_thread(repo.create, payload)
            self.invalidate_cache(domain)
            return created

    async def patch_record(
        self, row_number: int, payload: AnimePatchRequest, domain: str = "anime"
    ) -> AnimeRecord:
        repo = self._get_repository(domain)
        async with self._write_lock:
            updated = await asyncio.to_thread(repo.patch, row_number, payload)
            self.invalidate_cache(domain)
            return updated

    async def delete_record(
        self, row_number: int, expected_name: str, domain: str = "anime"
    ) -> DeleteResponse:
        repo = self._get_repository(domain)
        async with self._write_lock:
            deleted = await asyncio.to_thread(repo.delete, row_number, expected_name)
            self.invalidate_cache(domain)
            return deleted

    async def search_catalog(
        self, query: str, domain: str = "anime", limit: int = 10
    ) -> CatalogSearchResponse:
        provider = self._get_catalog_provider(domain)
        results = await provider.search(query=query, limit=limit)
        return CatalogSearchResponse(
            domain=domain,
            provider=provider.provider_name,
            query=query,
            results=results,
        )

    async def enrich_record(
        self,
        row_number: int,
        payload: AnimeEnrichRequest,
        domain: str = "anime",
    ) -> AnimeEnrichResponse:
        repo = self._get_repository(domain)
        provider = self._get_catalog_provider(domain)

        if payload.external_id:
            item = await provider.get_by_id(payload.external_id)
        else:
            search_query = (payload.query or payload.expected_name).strip()
            matches = await provider.search(search_query, limit=1)
            if not matches:
                raise CatalogProviderError(
                    f"No {provider.provider_name} catalog match found for '{search_query}'."
                )
            item = matches[0]

        async with self._write_lock:
            result = await asyncio.to_thread(
                repo.enrich,
                row_number,
                payload.expected_name,
                item,
                provider.provider_name,
            )
            self.invalidate_cache(domain)
            return result
