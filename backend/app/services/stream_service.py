"""Modular StreamProviderService with short-lived in-memory TTL caching."""

import asyncio
import re
import time
from typing import Dict, List, Literal, Optional

from app.core.exceptions import CatalogProviderError
from app.providers.base import MediaCatalogProvider
from app.providers.watch_base import BaseStreamProvider
from app.schemas.catalog import CatalogItem
from app.schemas.watch import (
    WatchEpisodesResponse,
    WatchResolveResponse,
    WatchSearchItem,
    WatchSearchResponse,
)


def _norm_title(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (value or "").lower()).strip()


def _title_score(query: str, candidate: str) -> int:
    q = _norm_title(query)
    c = _norm_title(candidate)
    if not q or not c:
        return 0
    if q == c:
        return 100
    if c.startswith(q) or q in c:
        return 75
    q_words = set(q.split())
    c_words = set(c.split())
    if not q_words:
        return 0
    return int(50 * len(q_words & c_words) / len(q_words))


class StreamProviderService:
    """Coordinates modular watch providers (anikoto.cz primary) + Kitsu metadata fallback."""

    def __init__(
        self,
        primary_provider: BaseStreamProvider,
        metadata_provider: Optional[MediaCatalogProvider] = None,
        cache_ttl_seconds: int = 300,
    ) -> None:
        self._provider = primary_provider
        self._metadata = metadata_provider
        self._ttl = max(0, cache_ttl_seconds)
        self._search_cache: Dict[str, tuple[float, WatchSearchResponse]] = {}
        self._episodes_cache: Dict[str, tuple[float, WatchEpisodesResponse]] = {}
        self._resolve_cache: Dict[str, tuple[float, WatchResolveResponse]] = {}

    def _from_kitsu(self, item: CatalogItem) -> WatchSearchItem:
        return WatchSearchItem(
            external_id=item.external_id,
            provider=item.provider,
            domain=item.domain,
            title=item.title,
            subtitle=item.subtitle,
            slug=None,
            watch_url=None,
            anime_id=None,
            poster_url=item.poster_url,
            synopsis=item.synopsis,
            release_year=item.release_year,
            episode_count=item.episode_count,
            rating=item.rating,
            genres=item.genres,
            source_url=item.source_url,
            sub_available=True,
            dub_available=False,
            watch_available=False,
        )

    async def search(self, query: str, limit: int = 10) -> WatchSearchResponse:
        cleaned = query.strip()
        if not cleaned:
            return WatchSearchResponse(query="", provider=self._provider.provider_name, results=[])

        cache_key = f"{cleaned.lower()}:{limit}"
        if self._ttl > 0 and cache_key in self._search_cache:
            exp, cached_resp = self._search_cache[cache_key]
            if time.monotonic() < exp:
                return cached_resp

        watch_task = self._provider.search(cleaned, limit=limit)
        meta_task = (
            self._metadata.search(cleaned, limit=limit)
            if self._metadata is not None
            else asyncio.sleep(0, result=[])
        )
        watch_res, meta_res = await asyncio.gather(
            watch_task, meta_task, return_exceptions=True
        )

        watch_err: Optional[str] = None
        watch_items: List[WatchSearchItem] = []
        if isinstance(watch_res, BaseException):
            watch_err = str(watch_res) or type(watch_res).__name__
        else:
            watch_items = watch_res

        meta_items: List[CatalogItem] = []
        if not isinstance(meta_res, BaseException) and isinstance(meta_res, list):
            meta_items = meta_res

        meta_by_norm: Dict[str, CatalogItem] = {
            _norm_title(m.title): m for m in meta_items if m.title
        }
        merged: List[WatchSearchItem] = []
        seen_norms: set[str] = set()

        for w in watch_items:
            key = _norm_title(w.title)
            seen_norms.add(key)
            meta = meta_by_norm.get(key)
            if meta is None and w.subtitle:
                meta = meta_by_norm.get(_norm_title(w.subtitle))
            if meta is not None:
                merged.append(
                    w.model_copy(
                        update={
                            "poster_url": w.poster_url or meta.poster_url,
                            "synopsis": w.synopsis or meta.synopsis,
                            "release_year": w.release_year or meta.release_year,
                            "episode_count": w.episode_count or meta.episode_count,
                            "rating": w.rating if w.rating is not None else meta.rating,
                            "genres": w.genres or meta.genres,
                            "source_url": meta.source_url or w.source_url,
                        }
                    )
                )
            else:
                merged.append(w)

        # Fallback: include Kitsu metadata entries if watch provider failed or returned partial hits
        if len(merged) < limit:
            for meta in meta_items:
                key = _norm_title(meta.title)
                if key in seen_norms:
                    continue
                seen_norms.add(key)
                merged.append(self._from_kitsu(meta))
                if len(merged) >= limit:
                    break

        response = WatchSearchResponse(
            query=cleaned,
            provider=self._provider.provider_name if watch_items else "kitsu",
            watch_provider_error=watch_err,
            results=merged[:limit],
        )
        if self._ttl > 0 and not watch_err:
            self._search_cache[cache_key] = (time.monotonic() + self._ttl, response)
        return response

    async def resolve_slug_for_title(self, title: str) -> str:
        """Resolve best Anikoto slug for a title from Google Sheet or Kitsu."""
        hits = await self._provider.search(title, limit=8)
        watchable = [h for h in hits if h.slug]
        if not watchable:
            raise CatalogProviderError(
                f"No playable stream found on Anikoto for '{title}'."
            )
        ranked = sorted(watchable, key=lambda h: _title_score(title, h.title), reverse=True)
        assert ranked[0].slug is not None
        return ranked[0].slug

    async def get_episodes(
        self, *, slug: Optional[str] = None, title: Optional[str] = None
    ) -> WatchEpisodesResponse:
        resolved_slug = (slug or "").strip()
        if not resolved_slug:
            if not title or not title.strip():
                raise CatalogProviderError("Either 'slug' or 'title' is required.")
            resolved_slug = await self.resolve_slug_for_title(title.strip())

        key = resolved_slug.lower()
        if self._ttl > 0 and key in self._episodes_cache:
            exp, cached_ep = self._episodes_cache[key]
            if time.monotonic() < exp:
                return cached_ep.model_copy(update={"cached": True})

        fresh = await self._provider.get_episodes(resolved_slug)
        if self._ttl > 0:
            self._episodes_cache[key] = (time.monotonic() + self._ttl, fresh)
        return fresh

    async def resolve_episode(
        self,
        *,
        slug: Optional[str] = None,
        title: Optional[str] = None,
        episode: int = 1,
        audio_type: Literal["sub", "dub"] = "sub",
    ) -> WatchResolveResponse:
        resolved_slug = (slug or "").strip()
        if not resolved_slug:
            if not title or not title.strip():
                raise CatalogProviderError("Either 'slug' or 'title' is required.")
            resolved_slug = await self.resolve_slug_for_title(title.strip())

        key = f"{resolved_slug.lower()}:{episode}:{audio_type}"
        if self._ttl > 0 and key in self._resolve_cache:
            exp, cached_res = self._resolve_cache[key]
            if time.monotonic() < exp:
                return cached_res.model_copy(update={"cached": True})

        fresh = await self._provider.resolve_episode(
            resolved_slug, episode, audio_type=audio_type
        )
        if self._ttl > 0:
            self._resolve_cache[key] = (time.monotonic() + self._ttl, fresh)
            self._episodes_cache[resolved_slug.lower()] = (
                time.monotonic() + self._ttl,
                WatchEpisodesResponse(
                    slug=fresh.slug,
                    title=fresh.title,
                    anime_id=fresh.anime_id,
                    poster_url=fresh.poster_url,
                    total_episodes=fresh.total_episodes,
                    episodes=fresh.episodes,
                    cached=False,
                ),
            )
        return fresh
