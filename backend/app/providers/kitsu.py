"""Kitsu JSON:API metadata provider for Anime."""

from typing import Any, Dict, List, Optional

import httpx

from app.core.exceptions import CatalogProviderError
from app.providers.base import MediaCatalogProvider
from app.schemas.catalog import CatalogItem


def _ensure_https(url: Optional[str]) -> Optional[str]:
    if not url:
        return None
    cleaned = url.strip()
    if cleaned.startswith("http://"):
        cleaned = "https://" + cleaned[len("http://") :]
    return cleaned if cleaned.startswith("https://") else None


def _parse_year(start_date: Optional[str]) -> Optional[int]:
    if not start_date or len(start_date) < 4:
        return None
    try:
        return int(start_date[:4])
    except ValueError:
        return None


def _parse_kitsu_rating(raw_rating: Optional[str]) -> Optional[float]:
    if not raw_rating:
        return None
    try:
        # Kitsu averageRating is on a 0..100 scale
        return round(float(raw_rating) / 10.0, 2)
    except ValueError:
        return None


class KitsuCatalogProvider(MediaCatalogProvider):
    """Adapter for the public Kitsu Anime API (https://kitsu.io/api/edge)."""

    provider_name = "kitsu"
    domain = "anime"

    def __init__(
        self,
        base_url: str = "https://kitsu.io/api/edge",
        timeout_seconds: float = 10.0,
        client: Optional[httpx.AsyncClient] = None,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._timeout = timeout_seconds
        self._external_client = client

    def _build_genre_map(self, included: List[Dict[str, Any]]) -> Dict[str, str]:
        genre_map: Dict[str, str] = {}
        for entry in included:
            if entry.get("type") == "genres":
                gid = str(entry.get("id", ""))
                name = str(entry.get("attributes", {}).get("name", "")).strip()
                if gid and name:
                    genre_map[gid] = name
        return genre_map

    def _normalize_item(
        self, raw: Dict[str, Any], genre_map: Dict[str, str]
    ) -> CatalogItem:
        item_id = str(raw.get("id", ""))
        attrs = raw.get("attributes", {}) or {}
        titles = attrs.get("titles", {}) or {}

        title = (
            attrs.get("canonicalTitle")
            or titles.get("en")
            or titles.get("en_jp")
            or titles.get("ja_jp")
            or "Untitled"
        )
        subtitle = titles.get("en_jp") if titles.get("en_jp") != title else titles.get("ja_jp")

        poster_images = attrs.get("posterImage", {}) or {}
        poster_url = _ensure_https(
            poster_images.get("large")
            or poster_images.get("medium")
            or poster_images.get("original")
        )

        slug = attrs.get("slug") or item_id
        source_url = _ensure_https(f"https://kitsu.io/anime/{slug}") if slug else None

        rel_genres = (
            raw.get("relationships", {})
            .get("genres", {})
            .get("data", [])
        )
        genres: List[str] = []
        for g_ref in rel_genres:
            g_name = genre_map.get(str(g_ref.get("id", "")))
            if g_name:
                genres.append(g_name)

        ep_count = attrs.get("episodeCount")
        parsed_ep = int(ep_count) if isinstance(ep_count, int) and ep_count >= 0 else None

        return CatalogItem(
            external_id=item_id,
            provider=self.provider_name,
            domain=self.domain,
            title=str(title).strip(),
            subtitle=str(subtitle).strip() if subtitle else None,
            synopsis=str(attrs.get("synopsis") or "").strip(),
            release_year=_parse_year(attrs.get("startDate")),
            episode_count=parsed_ep,
            status=str(attrs.get("status") or "").strip() or None,
            rating=_parse_kitsu_rating(attrs.get("averageRating")),
            genres=genres,
            poster_url=poster_url,
            source_url=source_url,
        )

    async def _get_json(self, path: str, params: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        url = f"{self._base_url}{path}"
        headers = {"Accept": "application/vnd.api+json"}
        try:
            if self._external_client is not None:
                resp = await self._external_client.get(url, params=params, headers=headers)
            else:
                async with httpx.AsyncClient(timeout=self._timeout) as client:
                    resp = await client.get(url, params=params, headers=headers)
            resp.raise_for_status()
            return resp.json()
        except httpx.HTTPStatusError as exc:
            raise CatalogProviderError(
                f"Kitsu API returned HTTP {exc.response.status_code}."
            ) from exc
        except httpx.RequestError as exc:
            raise CatalogProviderError(f"Kitsu API request failed: {exc}") from exc

    async def search(self, query: str, limit: int = 10) -> List[CatalogItem]:
        cleaned = query.strip()
        if not cleaned:
            return []
        payload = await self._get_json(
            "/anime",
            params={
                "filter[text]": cleaned,
                "page[limit]": max(1, min(limit, 20)),
                "include": "genres",
            },
        )
        genre_map = self._build_genre_map(payload.get("included", []) or [])
        return [
            self._normalize_item(entry, genre_map)
            for entry in (payload.get("data", []) or [])
        ]

    async def get_by_id(self, external_id: str) -> CatalogItem:
        payload = await self._get_json(
            f"/anime/{external_id.strip()}",
            params={"include": "genres"},
        )
        data = payload.get("data")
        if not data:
            raise CatalogProviderError(f"Kitsu item '{external_id}' not found.")
        genre_map = self._build_genre_map(payload.get("included", []) or [])
        return self._normalize_item(data, genre_map)
