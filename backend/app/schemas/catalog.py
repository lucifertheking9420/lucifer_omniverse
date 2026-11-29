"""Pydantic v2 schemas for external metadata catalog & Omniverse domains."""

from typing import List, Literal, Optional

from pydantic import BaseModel, Field


class CatalogItem(BaseModel):
    """Unified external media metadata card across Kitsu / TMDB / MAL."""

    external_id: str
    provider: str
    domain: str
    title: str
    subtitle: Optional[str] = None
    synopsis: str = ""
    release_year: Optional[int] = None
    episode_count: Optional[int] = None
    status: Optional[str] = None
    rating: Optional[float] = None
    genres: List[str] = Field(default_factory=list)
    poster_url: Optional[str] = None
    source_url: Optional[str] = None


class CatalogSearchResponse(BaseModel):
    domain: str
    provider: str
    query: str
    results: List[CatalogItem]


class DomainInfo(BaseModel):
    id: str
    label: str
    status: Literal["active", "coming_soon"]
    description: str
    catalog_provider: str
    storage_target: str


class DomainsResponse(BaseModel):
    domains: List[DomainInfo]
