"""Secondary stream provider adapter for hianime.lu."""

import base64
import html
import re
from typing import Dict, List, Literal, Optional
from urllib.parse import quote, urljoin, urlparse

import httpx

from app.core.exceptions import CatalogProviderError
from app.providers.watch_base import BaseStreamProvider
from app.schemas.watch import (
    WatchEpisodesResponse,
    WatchEpisodeSummary,
    WatchResolveResponse,
    WatchSearchItem,
    WatchServerSource,
)

_BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


def extract_hianime_slug(raw: str) -> str:
    """Extract clean slug from a hianime.lu URL, watch URL, or prefixed ID."""
    val = (raw or "").strip()
    if not val:
        return ""
    if val.lower().startswith("hianime:"):
        val = val[8:].strip()
    if val.startswith(("http://", "https://")):
        parsed = urlparse(val)
        host = (parsed.hostname or "").lower()
        if "hianime." not in host:
            return ""
        path = parsed.path.strip("/")
        if path.startswith("watch/"):
            path = path[6:].strip("/")
        return path.split("/")[0].strip()
    return val.strip("/")


def extract_hianime_id(slug: str) -> str:
    """Extract trailing numeric ID from a slug like overflow-uncensored-9744."""
    clean = extract_hianime_slug(slug)
    m = re.search(r"-(\d+)$", clean)
    return m.group(1) if m else ""


def _clean_text(raw: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", raw or ""))).strip()


def _safe_https_url(raw: str) -> Optional[str]:
    val = (raw or "").strip()
    if not val:
        return None
    if val.startswith("//"):
        val = "https:" + val
    parsed = urlparse(val)
    if parsed.scheme != "https" or not parsed.netloc:
        return None
    return val


def _decode_b64_url(encoded: str) -> Optional[str]:
    raw = (encoded or "").strip()
    if not raw:
        return None
    padded = raw + ("=" * ((4 - len(raw) % 4) % 4))
    try:
        decoded = base64.b64decode(padded).decode("utf-8", errors="ignore").strip()
    except Exception:
        return None
    return _safe_https_url(decoded)


class HiAnimeStreamProvider(BaseStreamProvider):
    """Secondary watch resolver using hianime.lu search/episode/server JSON endpoints."""

    provider_name = "hianime"
    domain = "anime"

    def __init__(
        self,
        base_url: str = "https://hianime.lu",
        timeout_seconds: float = 12.0,
        client: Optional[httpx.AsyncClient] = None,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._timeout = timeout_seconds
        self._client = client

    def _headers(self, *, ajax: bool = False, referer: Optional[str] = None) -> Dict[str, str]:
        hdrs = {
            "User-Agent": _BROWSER_UA,
            "Accept-Language": "en-US,en;q=0.9",
            "Accept": (
                "application/json, text/javascript, */*; q=0.01"
                if ajax
                else "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
            ),
        }
        if ajax:
            hdrs["X-Requested-With"] = "XMLHttpRequest"
        if referer:
            hdrs["Referer"] = referer
        return hdrs

    async def _get_text(self, url: str, *, ajax: bool = False, referer: Optional[str] = None) -> str:
        async def _do(client: httpx.AsyncClient) -> str:
            resp = await client.get(url, headers=self._headers(ajax=ajax, referer=referer))
            if resp.status_code < 200 or resp.status_code >= 300:
                raise CatalogProviderError(
                    f"Stream server temporarily unavailable (HTTP {resp.status_code})."
                )
            return resp.text

        try:
            if self._client is not None:
                return await _do(self._client)
            async with httpx.AsyncClient(timeout=self._timeout, follow_redirects=True) as client:
                return await _do(client)
        except CatalogProviderError:
            raise
        except httpx.HTTPError as exc:
            raise CatalogProviderError(f"Failed to reach stream server: {exc}") from exc

    async def _get_json(self, url: str, *, referer: Optional[str] = None) -> dict:
        async def _do(client: httpx.AsyncClient) -> dict:
            resp = await client.get(url, headers=self._headers(ajax=True, referer=referer))
            if resp.status_code < 200 or resp.status_code >= 300:
                raise CatalogProviderError(
                    f"Stream server temporarily unavailable (HTTP {resp.status_code})."
                )
            data = resp.json()
            if not isinstance(data, dict):
                raise CatalogProviderError("Stream server returned unexpected JSON shape.")
            return data

        try:
            if self._client is not None:
                return await _do(self._client)
            async with httpx.AsyncClient(timeout=self._timeout, follow_redirects=True) as client:
                return await _do(client)
        except CatalogProviderError:
            raise
        except ValueError as exc:
            raise CatalogProviderError("Stream server returned invalid JSON.") from exc
        except httpx.HTTPError as exc:
            raise CatalogProviderError(f"Failed to reach stream server: {exc}") from exc

    def _parse_search_html(self, html_text: str) -> List[WatchSearchItem]:
        blocks = re.split(r'<div\s+class="flw-item\b', html_text or "")
        items: List[WatchSearchItem] = []
        seen: set[str] = set()
        for blk in blocks[1:]:
            link_m = re.search(
                r'class=["\'][^"\']*film-poster-ahref[^"\']*["\'][^>]*data-id=["\'](\d+)["\']',
                blk,
                re.I,
            ) or re.search(r'data-id=["\'](\d+)["\']', blk, re.I)
            href_m = re.search(
                r'<h3[^>]*class=["\'][^"\']*film-name[^"\']*["\'][^>]*>\s*<a[^>]*href=["\']([^"\']+)["\'][^>]*>([\s\S]*?)</a>',
                blk,
                re.I,
            )
            if not href_m:
                continue
            href = href_m.group(1)
            slug = extract_hianime_slug(urljoin(self._base_url + "/", href))
            if not slug or slug in seen:
                continue
            seen.add(slug)

            title = _clean_text(href_m.group(2))
            if not title:
                continue
            jp_m = re.search(r'data-jname=["\']([^"\']+)["\']', href_m.group(0), re.I)
            subtitle = _clean_text(jp_m.group(1)) if jp_m else None
            if subtitle == title:
                subtitle = None

            img_m = re.search(r'<img[^>]+src=["\']([^"\']+)["\']', blk, re.I)
            poster = _safe_https_url(img_m.group(1)) if img_m else None

            sub_m = re.search(r'class=["\'][^"\']*tick-sub[^"\']*["\'][^>]*>[\s\S]*?(\d+)', blk, re.I)
            dub_m = re.search(r'class=["\'][^"\']*tick-dub[^"\']*["\'][^>]*>[\s\S]*?(\d+)', blk, re.I)
            eps_m = re.search(r'class=["\'][^"\']*tick-eps[^"\']*["\'][^>]*>[\s\S]*?(\d+)', blk, re.I)
            sub_cnt = int(sub_m.group(1)) if sub_m else None
            dub_cnt = int(dub_m.group(1)) if dub_m else None
            eps_cnt = int(eps_m.group(1)) if eps_m else None
            total = eps_cnt or sub_cnt or dub_cnt

            anime_id = link_m.group(1) if link_m else extract_hianime_id(slug)
            watch_url = f"{self._base_url}/{slug}"
            items.append(
                WatchSearchItem(
                    external_id=f"hianime:{slug}",
                    provider=self.provider_name,
                    domain=self.domain,
                    title=title,
                    subtitle=subtitle,
                    slug=f"hianime:{slug}",
                    watch_url=watch_url,
                    anime_id=anime_id or None,
                    poster_url=poster,
                    episode_count=total,
                    sub_count=sub_cnt,
                    dub_count=dub_cnt,
                    total_count=eps_cnt,
                    source_url=watch_url,
                    sub_available=(sub_cnt or 0) > 0 or dub_cnt is None,
                    dub_available=(dub_cnt or 0) > 0,
                    watch_available=True,
                )
            )
        return items

    def _parse_episodes_html(self, ep_html: str) -> List[WatchEpisodeSummary]:
        episodes: List[WatchEpisodeSummary] = []
        seen: set[int] = set()
        for m in re.finditer(r'<a\b([^>]*class=["\'][^"\']*ep-item[^"\']*["\'][^>]*)>', ep_html or "", re.I):
            attrs = m.group(1)
            num_m = re.search(r'data-number=["\'](\d+)["\']', attrs, re.I)
            id_m = re.search(r'data-id=["\'](\d+)["\']', attrs, re.I)
            if not num_m or not id_m:
                continue
            ep_num = int(num_m.group(1))
            if ep_num in seen:
                continue
            seen.add(ep_num)
            title_m = re.search(r'title=["\']([^"\']+)["\']', attrs, re.I)
            episodes.append(
                WatchEpisodeSummary(
                    episode_number=ep_num,
                    title=_clean_text(title_m.group(1)) if title_m else f"Episode {ep_num}",
                    episode_id=id_m.group(1),
                    servers_token=id_m.group(1),
                    sub_available=True,
                    dub_available=False,
                )
            )
        episodes.sort(key=lambda e: e.episode_number)
        return episodes

    def _parse_servers_html(self, srv_html: str) -> Dict[str, List[Dict[str, str]]]:
        grouped: Dict[str, List[Dict[str, str]]] = {"sub": [], "dub": []}
        for m in re.finditer(
            r'<div\b([^>]*class=["\'][^"\']*server-item[^"\']*["\'][^>]*)>',
            srv_html or "",
            re.I,
        ):
            attrs = m.group(1)
            type_m = re.search(r'data-type=["\']([^"\']+)["\']', attrs, re.I)
            hash_m = re.search(r'data-hash=["\']([^"\']+)["\']', attrs, re.I)
            if not type_m or not hash_m:
                continue
            raw_type = type_m.group(1).strip().lower()
            audio_key = "dub" if raw_type.startswith("dub") else "sub"
            embed_url = _decode_b64_url(hash_m.group(1))
            if not embed_url:
                continue
            name_m = re.search(r'data-server-name=["\']([^"\']+)["\']', attrs, re.I)
            grouped[audio_key].append(
                {
                    "embed_url": embed_url,
                    "raw_name": _clean_text(name_m.group(1)) if name_m else "Stream",
                }
            )
        return grouped

    async def search(self, query: str, limit: int = 10) -> List[WatchSearchItem]:
        cleaned = (query or "").strip()
        if not cleaned:
            return []
        url = f"{self._base_url}/search?keyword={quote(cleaned)}"
        html_text = await self._get_text(url, ajax=False)
        items = self._parse_search_html(html_text)
        return items[: max(1, limit)] if limit and limit > 0 else items

    async def get_episodes(self, slug: str) -> WatchEpisodesResponse:
        clean_slug = extract_hianime_slug(slug)
        if not clean_slug:
            raise CatalogProviderError("Invalid stream identifier.")
        page_url = f"{self._base_url}/{clean_slug}"
        page_html = await self._get_text(page_url, ajax=False)

        id_m = re.search(r'<meta[^>]+name=["\']hi-anime-id["\'][^>]+content=["\'](\d+)["\']', page_html, re.I)
        anime_id = id_m.group(1) if id_m else extract_hianime_id(clean_slug)
        if not anime_id:
            raise CatalogProviderError(f"Could not resolve stream ID for slug '{clean_slug}'.")

        title_m = (
            re.search(
                r'<h2[^>]*class=["\'][^"\']*film-name[^"\']*["\'][^>]*>([\s\S]*?)</h2>',
                page_html,
                re.I,
            )
            or re.search(
                r'<meta[^>]+property=["\']og:title["\'][^>]+content=["\']([^"\']+)["\']',
                page_html,
                re.I,
            )
        )
        title = _clean_text(title_m.group(1)) if title_m else clean_slug
        title = re.sub(r"\s*English\s+SUB\s+at\s+HiAnime\s*$", "", title, flags=re.I).strip()
        title = re.sub(r"\s*at\s+HiAnime\s*$", "", title, flags=re.I).strip() or clean_slug

        img_m = re.search(
            r'<meta[^>]+property=["\']og:image["\'][^>]+content=["\']([^"\']+)["\']',
            page_html,
            re.I,
        )
        poster = _safe_https_url(img_m.group(1)) if img_m else None

        ep_json = await self._get_json(
            f"{self._base_url}/api/theme/episode/list/{anime_id}",
            referer=page_url,
        )
        episodes = self._parse_episodes_html(str(ep_json.get("html") or ""))
        if not episodes:
            raise CatalogProviderError(f"No episodes currently available for '{title}'.")

        return WatchEpisodesResponse(
            slug=f"hianime:{clean_slug}",
            title=title,
            anime_id=anime_id,
            poster_url=poster,
            total_episodes=len(episodes),
            episodes=episodes,
            cached=False,
        )

    async def resolve_episode(
        self,
        slug: str,
        episode: int,
        audio_type: Literal["sub", "dub"] = "sub",
    ) -> WatchResolveResponse:
        clean_slug = extract_hianime_slug(slug)
        ep_bundle = await self.get_episodes(clean_slug)
        target = next((e for e in ep_bundle.episodes if e.episode_number == episode), None)
        if target is None:
            raise CatalogProviderError(f"Episode {episode} was not found for '{ep_bundle.title}'.")

        watch_ref = f"{self._base_url}/watch/{clean_slug}?ep={target.servers_token}"
        srv_json = await self._get_json(
            f"{self._base_url}/api/theme/episode/servers?episodeId={quote(target.servers_token)}",
            referer=watch_ref,
        )
        parsed = self._parse_servers_html(str(srv_json.get("html") or ""))

        available_audio: List[Literal["sub", "dub"]] = []
        if parsed["sub"]:
            available_audio.append("sub")
        if parsed["dub"]:
            available_audio.append("dub")
        if not available_audio:
            available_audio = ["sub"]

        selected_audio: Literal["sub", "dub"] = (
            audio_type if audio_type in available_audio else available_audio[0]
        )
        candidates = parsed[selected_audio][:4]
        if not candidates:
            raise CatalogProviderError(f"No stream servers returned for Episode {episode}.")

        servers: List[WatchServerSource] = []
        for idx, cand in enumerate(candidates, start=1):
            embed_url = cand["embed_url"]
            servers.append(
                WatchServerSource(
                    server_rank=idx,
                    server_label=f"Server {idx}" + (" (Primary)" if idx == 1 else ""),
                    provider_server_name=f"Stream {idx}",
                    audio_type=selected_audio,
                    playback_mode="embed",
                    stream_url=embed_url,
                    embed_url=embed_url,
                    requires_proxy=False,
                    referer=f"{self._base_url}/",
                    healthy=True,
                )
            )

        return WatchResolveResponse(
            slug=f"hianime:{clean_slug}",
            title=ep_bundle.title,
            anime_id=ep_bundle.anime_id,
            poster_url=ep_bundle.poster_url,
            episode=episode,
            total_episodes=ep_bundle.total_episodes,
            audio_type=selected_audio,
            available_audio_types=available_audio,
            source_page_url=watch_ref,
            servers=servers,
            episodes=ep_bundle.episodes,
            cached=False,
        )
