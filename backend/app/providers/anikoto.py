"""Primary Anikoto stream provider (https://anikoto.cz/watch)."""

import asyncio
import base64
import html
import json
import re
from html.parser import HTMLParser
from typing import Any, Dict, List, Literal, Optional, Tuple
from urllib.parse import parse_qs, urljoin, urlparse

import httpx
from cryptography.hazmat.primitives import padding
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

from app.core.exceptions import CatalogProviderError
from app.providers.watch_base import BaseStreamProvider
from app.schemas.watch import (
    WatchEpisodesResponse,
    WatchEpisodeSummary,
    WatchResolveResponse,
    WatchSearchItem,
    WatchServerSource,
    WatchSubtitleTrack,
)

_WATCH_SLUG_RE = re.compile(r"/watch/([^/?#]+)", re.IGNORECASE)
_DIRECT_MEDIA_RE = re.compile(r"\.(?:m3u8|mp4)(?:[?#].*)?$", re.IGNORECASE)
_MEGAPLAY_ENC_KEY = b"i?LMTAx0Q6,:}50U".ljust(32, b"\x00")[:32]
_MEGAPLAY_ENC_IV = b"W0;27ToaUpl_P%'c".ljust(16, b"\x00")[:16]


def _decrypt_megaplay_enc(enc_b64u: str) -> Optional[Dict[str, Any]]:
    """Decrypt standard MegaPlay/VidTube AES-256-CBC `enc` payload into {file: ...}."""
    if not enc_b64u:
        return None
    try:
        padded_b64 = enc_b64u.replace("-", "+").replace("_", "/")
        padded_b64 += "=" * ((4 - len(padded_b64) % 4) % 4)
        raw = base64.b64decode(padded_b64)
        decryptor = Cipher(
            algorithms.AES(_MEGAPLAY_ENC_KEY),
            modes.CBC(_MEGAPLAY_ENC_IV),
        ).decryptor()
        padded_plain = decryptor.update(raw) + decryptor.finalize()
        unpadder = padding.PKCS7(128).unpadder()
        plain = unpadder.update(padded_plain) + unpadder.finalize()
        parsed = json.loads(plain.decode("utf-8"))
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


def _extract_slug(href: str) -> Optional[str]:
    match = _WATCH_SLUG_RE.search(href or "")
    if not match:
        return None
    slug = match.group(1).strip().strip("/")
    return slug or None


def _clean_text(raw: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(raw or "")).strip()


def _parse_int(raw: Optional[str]) -> Optional[int]:
    if not raw:
        return None
    digits = re.sub(r"[^0-9]", "", raw)
    if not digits:
        return None
    try:
        return int(digits)
    except ValueError:
        return None


def _parse_float(raw: Optional[str]) -> Optional[float]:
    if not raw:
        return None
    try:
        return round(float(raw.strip()), 2)
    except ValueError:
        return None


class _AnikotoFilterParser(HTMLParser):
    """Lightweight parser for https://anikoto.cz/filter?keyword=... item cards."""

    def __init__(self, base_url: str) -> None:
        super().__init__(convert_charrefs=True)
        self._base_url = base_url.rstrip("/")
        self.items: List[Dict[str, Any]] = []
        self._in_list = False
        self._list_depth = 0
        self._current: Optional[Dict[str, Any]] = None
        self._item_depth = 0
        self._capture_mode: Optional[str] = None
        self._capture_buf: List[str] = []

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        classes = set(attr_map.get("class", "").split())

        if tag == "div" and attr_map.get("id") == "list-items":
            self._in_list = True
            self._list_depth = 1
            return

        if not self._in_list:
            return

        if tag == "div":
            self._list_depth += 1

        if tag == "div" and "item" in classes and self._current is None:
            self._current = {
                "anime_id": None,
                "slug": None,
                "watch_url": None,
                "poster_url": None,
                "title": "",
                "subtitle": None,
                "sub_count": None,
                "dub_count": None,
                "total_count": None,
                "genres": [],
                "rating": None,
            }
            self._item_depth = 1
            return

        if self._current is None:
            return

        if tag == "div":
            self._item_depth += 1

        if "poster" in classes and attr_map.get("data-tip") and not self._current["anime_id"]:
            self._current["anime_id"] = attr_map["data-tip"].strip()

        if tag == "a":
            href = attr_map.get("href", "")
            if "/watch/" in href and not self._current["slug"]:
                slug = _extract_slug(href)
                if slug:
                    self._current["slug"] = slug
                    self._current["watch_url"] = f"{self._base_url}/watch/{slug}"
            if "name" in classes or "d-title" in classes:
                if attr_map.get("data-jp"):
                    self._current["subtitle"] = _clean_text(attr_map["data-jp"])
                self._capture_mode = "title"
                self._capture_buf = []
            elif "/genre/" in href:
                self._capture_mode = "genre"
                self._capture_buf = []

        elif tag == "img" and not self._current["poster_url"]:
            src = attr_map.get("src") or attr_map.get("data-src") or ""
            if src.startswith("http"):
                self._current["poster_url"] = src
            elif src.startswith("/"):
                self._current["poster_url"] = urljoin(self._base_url, src)
            if not self._current["title"] and attr_map.get("alt"):
                self._current["title"] = _clean_text(attr_map["alt"])

        elif tag == "span":
            if "ep-status" in classes:
                if "sub" in classes:
                    self._capture_mode = "sub_count"
                    self._capture_buf = []
                elif "dub" in classes:
                    self._capture_mode = "dub_count"
                    self._capture_buf = []
                elif "total" in classes:
                    self._capture_mode = "total_count"
                    self._capture_buf = []
            elif self._capture_mode == "rated_div":
                self._capture_mode = "rating"
                self._capture_buf = []

        elif tag == "div" and "rated" in classes:
            self._capture_mode = "rated_div"

    def handle_data(self, data: str) -> None:
        if self._current is not None and self._capture_mode in (
            "title",
            "genre",
            "sub_count",
            "dub_count",
            "total_count",
            "rating",
        ):
            self._capture_buf.append(data)

    def handle_endtag(self, tag: str) -> None:
        if not self._in_list:
            return

        if self._current is not None and self._capture_mode:
            text = _clean_text("".join(self._capture_buf))
            if tag == "a" and self._capture_mode == "title":
                if text:
                    self._current["title"] = text
                self._capture_mode = None
            elif tag == "a" and self._capture_mode == "genre":
                if text:
                    self._current["genres"].append(text)
                self._capture_mode = None
            elif tag == "span" and self._capture_mode == "sub_count":
                self._current["sub_count"] = _parse_int(text)
                self._capture_mode = None
            elif tag == "span" and self._capture_mode == "dub_count":
                self._current["dub_count"] = _parse_int(text)
                self._capture_mode = None
            elif tag == "span" and self._capture_mode == "total_count":
                self._current["total_count"] = _parse_int(text)
                self._capture_mode = None
            elif tag == "span" and self._capture_mode == "rating":
                self._current["rating"] = _parse_float(text)
                self._capture_mode = None

        if tag == "div":
            if self._current is not None:
                self._item_depth -= 1
                if self._item_depth <= 0:
                    if self._current["slug"] and self._current["title"]:
                        self.items.append(self._current)
                    self._current = None
                    self._capture_mode = None
            self._list_depth -= 1
            if self._list_depth <= 0:
                self._in_list = False


class _AnikotoEpisodeParser(HTMLParser):
    """Parses episode anchors from /ajax/episode/list/{id}."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.episodes: List[WatchEpisodeSummary] = []
        self._in_ep_anchor = False
        self._cur_ep: Optional[Dict[str, Any]] = None
        self._title_buf: List[str] = []

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        if tag != "a":
            return
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        ep_num = _parse_int(attr_map.get("data-num") or attr_map.get("data-slug"))
        ep_id = attr_map.get("data-id", "").strip()
        ids = attr_map.get("data-ids", "").strip()
        if ep_num is None or ep_num < 1 or not ids:
            return
        self._in_ep_anchor = True
        self._title_buf = []
        self._cur_ep = {
            "episode_number": ep_num,
            "episode_id": ep_id,
            "sub_available": attr_map.get("data-sub", "1") == "1",
            "dub_available": attr_map.get("data-dub", "0") == "1",
            "servers_token": ids,
        }

    def handle_data(self, data: str) -> None:
        if self._in_ep_anchor:
            self._title_buf.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self._in_ep_anchor and self._cur_ep is not None:
            raw_title = _clean_text("".join(self._title_buf))
            ep_num_str = str(self._cur_ep["episode_number"])
            cleaned_title = raw_title if raw_title and raw_title != ep_num_str else None
            self.episodes.append(
                WatchEpisodeSummary(
                    episode_number=self._cur_ep["episode_number"],
                    title=cleaned_title,
                    episode_id=self._cur_ep["episode_id"],
                    sub_available=self._cur_ep["sub_available"],
                    dub_available=self._cur_ep["dub_available"],
                    servers_token=self._cur_ep["servers_token"],
                )
            )
            self._in_ep_anchor = False
            self._cur_ep = None


class _AnikotoServerParser(HTMLParser):
    """Parses Sub/Dub server items from /ajax/server/list?servers=..."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.servers_by_type: Dict[str, List[Dict[str, str]]] = {"sub": [], "dub": []}
        self._current_type: Optional[str] = None
        self._type_depth = 0
        self._cur_li: Optional[Dict[str, str]] = None
        self._li_buf: List[str] = []

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        classes = set(attr_map.get("class", "").split())
        if tag == "div" and "type" in classes and attr_map.get("data-type") in ("sub", "dub"):
            self._current_type = attr_map["data-type"]
            self._type_depth = 1
            return

        if self._current_type is not None and tag == "div":
            self._type_depth += 1

        if tag == "li" and self._current_type is not None:
            link_id = attr_map.get("data-link-id", "").strip()
            if link_id:
                self._cur_li = {
                    "link_id": link_id,
                    "sv_id": attr_map.get("data-sv-id", "").strip(),
                    "ep_id": attr_map.get("data-ep-id", "").strip(),
                }
                self._li_buf = []

    def handle_data(self, data: str) -> None:
        if self._cur_li is not None:
            self._li_buf.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "li" and self._cur_li is not None and self._current_type is not None:
            fallback_name = f"Server {len(self.servers_by_type[self._current_type]) + 1}"
            name = _clean_text("".join(self._li_buf)) or fallback_name
            self._cur_li["name"] = name
            self.servers_by_type[self._current_type].append(self._cur_li)
            self._cur_li = None

        if tag == "div" and self._current_type is not None:
            self._type_depth -= 1
            if self._type_depth <= 0:
                self._current_type = None


class AnikotoStreamProvider(BaseStreamProvider):
    """Watch resolver for https://anikoto.cz/watch with Server 1/2/3 + Sub/Dub support."""

    provider_name = "anikoto"
    domain = "anime"

    def __init__(
        self,
        base_url: str = "https://anikoto.cz",
        timeout_seconds: float = 12.0,
        client: Optional[httpx.AsyncClient] = None,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._timeout = timeout_seconds
        self._external_client = client

    def _headers(self, *, ajax: bool = False, referer: Optional[str] = None) -> Dict[str, str]:
        hdrs = {
            "User-Agent": (
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            ),
            "Accept-Language": "en-US,en;q=0.9",
        }
        if ajax:
            hdrs["X-Requested-With"] = "XMLHttpRequest"
            hdrs["Accept"] = "application/json, text/javascript, */*; q=0.01"
        else:
            hdrs["Accept"] = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
        if referer:
            hdrs["Referer"] = referer
        return hdrs

    async def _get_text(
        self,
        url: str,
        *,
        params: Optional[Dict[str, Any]] = None,
        ajax: bool = False,
        referer: Optional[str] = None,
    ) -> str:
        headers = self._headers(ajax=ajax, referer=referer)
        try:
            if self._external_client is not None:
                resp = await self._external_client.get(url, params=params, headers=headers)
            else:
                async with httpx.AsyncClient(
                    timeout=self._timeout, follow_redirects=True
                ) as client:
                    resp = await client.get(url, params=params, headers=headers)
            resp.raise_for_status()
            return resp.text
        except httpx.HTTPStatusError as exc:
            raise CatalogProviderError(
                f"Stream server temporarily unavailable (HTTP {exc.response.status_code})."
            ) from exc
        except httpx.RequestError as exc:
            raise CatalogProviderError(f"Failed to reach stream server: {exc}") from exc

    async def _get_json(
        self,
        url: str,
        *,
        params: Optional[Dict[str, Any]] = None,
        referer: Optional[str] = None,
    ) -> Dict[str, Any]:
        headers = self._headers(ajax=True, referer=referer)
        try:
            if self._external_client is not None:
                resp = await self._external_client.get(url, params=params, headers=headers)
            else:
                async with httpx.AsyncClient(
                    timeout=self._timeout, follow_redirects=True
                ) as client:
                    resp = await client.get(url, params=params, headers=headers)
            resp.raise_for_status()
            data = resp.json()
        except httpx.HTTPStatusError as exc:
            raise CatalogProviderError(
                f"Stream server temporarily unavailable (HTTP {exc.response.status_code})."
            ) from exc
        except httpx.RequestError as exc:
            raise CatalogProviderError(f"Failed to reach stream server: {exc}") from exc
        except Exception as exc:
            raise CatalogProviderError("Stream server returned invalid JSON.") from exc

        if not isinstance(data, dict):
            raise CatalogProviderError("Stream server returned unexpected JSON shape.")
        return data

    async def search(self, query: str, limit: int = 10) -> List[WatchSearchItem]:
        cleaned = query.strip()
        if not cleaned:
            return []
        html_text = await self._get_text(
            f"{self._base_url}/filter",
            params={"keyword": cleaned},
        )
        parser = _AnikotoFilterParser(self._base_url)
        parser.feed(html_text)
        parser.close()

        items: List[WatchSearchItem] = []
        for raw in parser.items[: max(1, min(limit, 20))]:
            ep_total = raw["total_count"] or raw["sub_count"] or raw["dub_count"]
            items.append(
                WatchSearchItem(
                    external_id=f"anikoto:{raw['slug']}",
                    provider=self.provider_name,
                    domain=self.domain,
                    title=raw["title"],
                    subtitle=raw["subtitle"] if raw["subtitle"] != raw["title"] else None,
                    slug=raw["slug"],
                    watch_url=raw["watch_url"],
                    anime_id=raw["anime_id"],
                    poster_url=raw["poster_url"],
                    episode_count=ep_total,
                    rating=raw["rating"],
                    genres=raw["genres"][:5],
                    source_url=raw["watch_url"],
                    sub_available=(raw["sub_count"] or 0) > 0 or raw["dub_count"] is None,
                    dub_available=(raw["dub_count"] or 0) > 0,
                    watch_available=True,
                )
            )
        return items

    async def _fetch_watch_page_meta(self, slug: str) -> Tuple[str, str, Optional[str], str]:
        cleaned_slug = slug.strip().strip("/")
        watch_url = f"{self._base_url}/watch/{cleaned_slug}"
        page_html = await self._get_text(watch_url)

        id_match = re.search(
            r'id=["\']watch-main["\'][^>]*data-id=["\']([^"\']+)["\']',
            page_html,
            re.IGNORECASE,
        )
        if not id_match:
            id_match = re.search(r'data-id=["\'](\d+)["\']', page_html, re.IGNORECASE)
        if not id_match:
            raise CatalogProviderError(
                f"Could not resolve stream ID for slug '{cleaned_slug}'."
            )
        anime_id = id_match.group(1).strip()

        title_match = re.search(
            r'<h1[^>]*class=["\'][^"\']*title[^"\']*["\'][^>]*>(.*?)</h1>',
            page_html,
            re.IGNORECASE | re.DOTALL,
        )
        if not title_match:
            title_match = re.search(
                r'<meta[^>]*property=["\']og:title["\'][^>]*content=["\']([^"\']+)["\']',
                page_html,
                re.IGNORECASE,
            )
        title = _clean_text(re.sub(r"<[^>]+>", " ", title_match.group(1))) if title_match else cleaned_slug
        title = re.sub(r"^Watch Free!\s*", "", title, flags=re.IGNORECASE)
        title = re.sub(r"\s*Online in HD - Anikoto$", "", title, flags=re.IGNORECASE).strip()

        poster_match = re.search(
            r'<meta[^>]*property=["\']og:image["\'][^>]*content=["\']([^"\']+)["\']',
            page_html,
            re.IGNORECASE,
        )
        poster_url = poster_match.group(1).strip() if poster_match else None
        return anime_id, title or cleaned_slug, poster_url, watch_url

    async def get_episodes(self, slug: str) -> WatchEpisodesResponse:
        cleaned_slug = slug.strip().strip("/")
        anime_id, title, poster_url, watch_url = await self._fetch_watch_page_meta(cleaned_slug)
        ep_json = await self._get_json(
            f"{self._base_url}/ajax/episode/list/{anime_id}",
            referer=watch_url,
        )
        ep_html = str(ep_json.get("result") or "")
        ep_parser = _AnikotoEpisodeParser()
        ep_parser.feed(ep_html)
        ep_parser.close()

        episodes = sorted(ep_parser.episodes, key=lambda e: e.episode_number)
        if not episodes:
            raise CatalogProviderError(f"No episodes currently available for '{title}'.")

        return WatchEpisodesResponse(
            slug=cleaned_slug,
            title=title,
            anime_id=anime_id,
            poster_url=poster_url,
            total_episodes=len(episodes),
            episodes=episodes,
            cached=False,
        )

    def _parse_tracks(self, raw_tracks: Any) -> List[WatchSubtitleTrack]:
        subtitles: List[WatchSubtitleTrack] = []
        if not isinstance(raw_tracks, list):
            return subtitles
        for idx, tr in enumerate(raw_tracks):
            if isinstance(tr, dict) and tr.get("file"):
                label = str(tr.get("label") or f"Track {idx + 1}")
                subtitles.append(
                    WatchSubtitleTrack(
                        url=str(tr["file"]),
                        label=label,
                        lang="en" if "eng" in label.lower() else label[:2].lower(),
                        default=bool(tr.get("default")) or "english" in label.lower(),
                    )
                )
        return subtitles

    async def _raw_get(
        self, url: str, *, headers: Dict[str, str], params: Optional[Dict[str, Any]] = None
    ) -> httpx.Response:
        if self._external_client is not None:
            return await self._external_client.get(url, params=params, headers=headers)
        async with httpx.AsyncClient(timeout=self._timeout, follow_redirects=True) as client:
            return await client.get(url, params=params, headers=headers)

    async def _extract_embed_hls(
        self,
        embed_url: str,
        anikoto_referer: str,
    ) -> Tuple[Optional[str], List[WatchSubtitleTrack], Optional[str], bool, Optional[str]]:
        """Inspect an embed page for direct .m3u8 + .vtt tracks and verify HTTP health."""
        parsed = urlparse(embed_url)
        if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
            return None, [], None, False, "Invalid embed URL"

        embed_origin = f"{parsed.scheme}://{parsed.netloc}"
        embed_referer = f"{embed_origin}/"
        try:
            page_resp = await self._raw_get(
                embed_url,
                headers={**self._headers(ajax=False, referer=anikoto_referer)},
            )
        except httpx.RequestError as exc:
            return None, [], None, False, f"Embed unreachable: {exc}"

        if page_resp.status_code in (404, 410) or page_resp.status_code >= 500:
            return None, [], None, False, f"Embed returned HTTP {page_resp.status_code}"

        html_text = page_resp.text or ""
        id_match = re.search(r'data-id=["\']([^"\']+)["\']', html_text, re.IGNORECASE)
        extracted_tracks: List[WatchSubtitleTrack] = []
        stream_url: Optional[str] = None

        if id_match:
            file_id = id_match.group(1).strip()
            qs = parse_qs(parsed.query)
            gs_params: Dict[str, Any] = {"id": file_id}
            if qs.get("s"):
                gs_params["s"] = qs["s"][0]
            gs_path = "/videojs/stream/getSources" if "/videojs/" in parsed.path else "/stream/getSources"
            try:
                gs_resp = await self._raw_get(
                    f"{embed_origin}{gs_path}",
                    params=gs_params,
                    headers=self._headers(ajax=True, referer=embed_url),
                )
                if 200 <= gs_resp.status_code < 300:
                    gs_data = gs_resp.json()
                    if isinstance(gs_data, dict):
                        extracted_tracks = self._parse_tracks(gs_data.get("tracks"))
                        src_obj = gs_data.get("sources")
                        if isinstance(src_obj, dict) and src_obj.get("file"):
                            stream_url = str(src_obj["file"]).strip()
                        elif isinstance(src_obj, list) and src_obj and isinstance(src_obj[0], dict):
                            stream_url = str(src_obj[0].get("file") or "").strip() or None
                        elif isinstance(gs_data.get("enc"), str):
                            decrypted = _decrypt_megaplay_enc(gs_data["enc"])
                            if decrypted and isinstance(decrypted.get("file"), str):
                                stream_url = decrypted["file"].strip()
            except Exception:
                stream_url = None

        if not stream_url:
            direct_m3u8 = re.search(
                r'(https?://[^"\'\s<>]+\.m3u8(?:\?[^"\'\s<>]*)?)',
                html_text,
                re.IGNORECASE,
            )
            if direct_m3u8:
                stream_url = direct_m3u8.group(1)

        if stream_url:
            try:
                probe = await self._raw_get(
                    stream_url,
                    headers={
                        **self._headers(ajax=False, referer=embed_referer),
                        "Origin": embed_origin,
                        "Accept": "application/vnd.apple.mpegurl,application/x-mpegURL,*/*",
                    },
                )
                if 200 <= probe.status_code < 300 and (
                    "#EXTM3U" in (probe.text or "") or ".mp4" in urlparse(stream_url).path.lower()
                ):
                    return stream_url, extracted_tracks, embed_referer, True, None
                note = f"Stream CDN returned HTTP {probe.status_code}"
                # Embed page itself returned 200; allow embed fallback but flag note
                return None, extracted_tracks, embed_referer, True, note
            except httpx.RequestError as exc:
                return None, extracted_tracks, embed_referer, True, f"Stream probe failed: {exc}"

        return None, extracted_tracks, embed_referer, 200 <= page_resp.status_code < 400, (
            None if page_resp.status_code < 400 else f"HTTP {page_resp.status_code}"
        )

    async def _classify_resolved_result(
        self,
        *,
        rank: int,
        raw_server: Dict[str, str],
        audio_type: Literal["sub", "dub"],
        result_obj: Dict[str, Any],
        referer: str,
    ) -> Optional[WatchServerSource]:
        raw_url = str(result_obj.get("url") or "").strip()
        if not raw_url:
            return None

        subtitles = self._parse_tracks(result_obj.get("tracks"))

        # Direct HLS/MP4 source if provided unencrypted in result.sources or result.url
        sources_obj = result_obj.get("sources")
        direct_stream: Optional[str] = None
        if isinstance(sources_obj, dict) and sources_obj.get("file"):
            direct_stream = str(sources_obj["file"]).strip()
        elif isinstance(sources_obj, list) and sources_obj and isinstance(sources_obj[0], dict):
            direct_stream = str(sources_obj[0].get("file") or "").strip() or None
        elif _DIRECT_MEDIA_RE.search(raw_url):
            direct_stream = raw_url

        if direct_stream:
            mode: Literal["hls", "mp4", "embed"] = (
                "mp4" if ".mp4" in urlparse(direct_stream).path.lower() else "hls"
            )
            return WatchServerSource(
                server_rank=rank,
                server_label=f"Server {rank}" + (" (Primary)" if rank == 1 else ""),
                provider_server_name=raw_server["name"],
                audio_type=audio_type,
                link_id=raw_server["link_id"],
                playback_mode=mode,
                stream_url=direct_stream,
                embed_url=raw_url if raw_url != direct_stream else None,
                referer=referer,
                requires_proxy=False,
                healthy=True,
                subtitles=subtitles,
            )

        extracted_stream, extracted_tracks, stream_ref, healthy, health_note = (
            await self._extract_embed_hls(raw_url, referer)
        )
        merged_tracks = subtitles or extracted_tracks

        if extracted_stream:
            mode_ext: Literal["hls", "mp4", "embed"] = (
                "mp4" if ".mp4" in urlparse(extracted_stream).path.lower() else "hls"
            )
            return WatchServerSource(
                server_rank=rank,
                server_label=f"Server {rank}" + (" (Primary)" if rank == 1 else ""),
                provider_server_name=raw_server["name"],
                audio_type=audio_type,
                link_id=raw_server["link_id"],
                playback_mode=mode_ext,
                stream_url=extracted_stream,
                embed_url=raw_url,
                referer=stream_ref or referer,
                requires_proxy=True,
                healthy=True,
                health_note=None,
                subtitles=merged_tracks,
            )

        return WatchServerSource(
            server_rank=rank,
            server_label=f"Server {rank}" + (" (Primary)" if rank == 1 else ""),
            provider_server_name=raw_server["name"],
            audio_type=audio_type,
            link_id=raw_server["link_id"],
            playback_mode="embed",
            stream_url=None,
            embed_url=raw_url,
            referer=stream_ref or referer,
            requires_proxy=False,
            healthy=healthy,
            health_note=health_note,
            subtitles=merged_tracks,
        )

    async def resolve_episode(
        self,
        slug: str,
        episode: int,
        audio_type: Literal["sub", "dub"] = "sub",
    ) -> WatchResolveResponse:
        ep_bundle = await self.get_episodes(slug)
        target_ep = next(
            (ep for ep in ep_bundle.episodes if ep.episode_number == episode),
            None,
        )
        if target_ep is None:
            raise CatalogProviderError(
                f"Episode {episode} was not found for '{ep_bundle.title}'."
            )

        watch_ep_url = f"{self._base_url}/watch/{ep_bundle.slug}/ep-{episode}"
        srv_json = await self._get_json(
            f"{self._base_url}/ajax/server/list",
            params={"servers": target_ep.servers_token},
            referer=watch_ep_url,
        )
        srv_html = str(srv_json.get("result") or "")
        srv_parser = _AnikotoServerParser()
        srv_parser.feed(srv_html)
        srv_parser.close()

        available_audio: List[Literal["sub", "dub"]] = []
        if srv_parser.servers_by_type["sub"]:
            available_audio.append("sub")
        if srv_parser.servers_by_type["dub"]:
            available_audio.append("dub")
        if not available_audio:
            available_audio = ["sub"]

        selected_audio: Literal["sub", "dub"] = (
            audio_type if audio_type in available_audio else available_audio[0]
        )
        candidates = srv_parser.servers_by_type.get(selected_audio) or []

        async def _resolve_one(
            idx: int, raw_srv: Dict[str, str]
        ) -> Optional[Tuple[WatchServerSource, Any, Any]]:
            try:
                emb_json = await self._get_json(
                    f"{self._base_url}/ajax/server",
                    params={"get": raw_srv["link_id"]},
                    referer=watch_ep_url,
                )
            except CatalogProviderError:
                return None

            result_obj = emb_json.get("result")
            if not isinstance(result_obj, dict):
                return None

            classified = await self._classify_resolved_result(
                rank=idx,
                raw_server=raw_srv,
                audio_type=selected_audio,
                result_obj=result_obj,
                referer=watch_ep_url,
            )
            if classified is None:
                return None
            skip_data = result_obj.get("skip_data")
            return classified, (skip_data.get("intro") if isinstance(skip_data, dict) else None), (
                skip_data.get("outro") if isinstance(skip_data, dict) else None
            )

        raw_outcomes = await asyncio.gather(
            *(_resolve_one(idx, srv) for idx, srv in enumerate(candidates[:4], start=1))
        )

        intro: Optional[List[int]] = None
        outro: Optional[List[int]] = None
        collected: List[WatchServerSource] = []
        for outcome in raw_outcomes:
            if outcome is None:
                continue
            srv_obj, raw_intro, raw_outro = outcome
            if intro is None and isinstance(raw_intro, list):
                intro = [int(x) for x in raw_intro[:2]]
            if outro is None and isinstance(raw_outro, list):
                outro = [int(x) for x in raw_outro[:2]]
            collected.append(srv_obj)

        # Prefer healthy direct HLS servers first, then healthy embeds, then unhealthy fallbacks
        collected.sort(
            key=lambda s: (
                0 if s.healthy else 1,
                0 if s.playback_mode in ("hls", "mp4") else 1,
                s.server_rank,
            )
        )
        resolved_servers: List[WatchServerSource] = []
        for final_rank, srv_obj in enumerate(collected[:3], start=1):
            resolved_servers.append(
                srv_obj.model_copy(
                    update={
                        "server_rank": final_rank,
                        "server_label": f"Server {final_rank}" + (" (Primary)" if final_rank == 1 else ""),
                    }
                )
            )

        if not resolved_servers:
            raise CatalogProviderError(
                f"No playable servers returned for '{ep_bundle.title}' "
                f"Episode {episode} ({selected_audio.upper()})."
            )

        return WatchResolveResponse(
            slug=ep_bundle.slug,
            title=ep_bundle.title,
            anime_id=ep_bundle.anime_id,
            poster_url=ep_bundle.poster_url,
            episode=episode,
            audio_type=selected_audio,
            available_audio_types=available_audio,
            total_episodes=ep_bundle.total_episodes,
            episodes=ep_bundle.episodes,
            servers=resolved_servers,
            intro=intro,
            outro=outro,
            source_page_url=watch_ep_url,
            cached=False,
        )
