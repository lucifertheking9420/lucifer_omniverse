"""Watch & stream resolution endpoints (/api/v1/watch)."""

import ipaddress
import re
import socket
from typing import Literal, Optional
from urllib.parse import quote, urljoin, urlparse

import httpx
from fastapi import APIRouter, Depends, Query, Response

from app.api.dependencies import get_stream_service
from app.core.exceptions import CatalogProviderError, ValidationRuleError
from app.core.security import verify_auth
from app.schemas.watch import (
    WatchEpisodesResponse,
    WatchResolveResponse,
    WatchSearchResponse,
)
from app.services.stream_service import StreamProviderService

router = APIRouter(prefix="/watch", tags=["Watch"])

_MAX_PROXY_BYTES = 20 * 1024 * 1024
_URI_ATTR_RE = re.compile(r'URI="([^"]+)"', re.IGNORECASE)


def _validate_public_https_url(raw_url: str) -> str:
    cleaned = raw_url.strip()
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() != "https" or not parsed.netloc or not parsed.hostname:
        raise ValidationRuleError("Proxy only accepts valid public HTTPS URLs.")

    host = parsed.hostname.lower().strip(".")
    if (
        host in ("localhost", "metadata.google.internal")
        or host.endswith(".localhost")
        or host.endswith(".local")
        or host.endswith(".internal")
    ):
        raise ValidationRuleError("Proxy refuses local or internal hostnames.")

    try:
        ip = ipaddress.ip_address(host)
        if (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
        ):
            raise ValidationRuleError("Proxy refuses non-public IP addresses.")
    except ValueError:
        try:
            infos = socket.getaddrinfo(host, None)
            for info in infos:
                addr_str = info[4][0].split("%")[0]
                resolved_ip = ipaddress.ip_address(addr_str)
                if (
                    resolved_ip.is_private
                    or resolved_ip.is_loopback
                    or resolved_ip.is_link_local
                    or resolved_ip.is_multicast
                    or resolved_ip.is_reserved
                    or resolved_ip.is_unspecified
                ):
                    raise ValidationRuleError("Proxy refuses targets resolving to private IPs.")
        except socket.gaierror:
            pass

    return cleaned


def _rewrite_m3u8(playlist: str, base_url: str, referer: Optional[str]) -> str:
    """Rewrite HLS segment/sub-playlist/key URIs through the CORS proxy."""
    ref_q = f"&referer={quote(referer, safe='')}" if referer else ""

    def wrap_url(target: str) -> str:
        abs_url = urljoin(base_url, target)
        return f"/api/v1/watch/proxy?url={quote(abs_url, safe='')}{ref_q}"

    lines = []
    for line in playlist.splitlines():
        stripped = line.strip()
        if not stripped:
            lines.append(line)
        elif stripped.startswith("#"):
            lines.append(_URI_ATTR_RE.sub(lambda m: f'URI="{wrap_url(m.group(1))}"', line))
        else:
            lines.append(wrap_url(stripped))
    return "\n".join(lines)


@router.get("/search", response_model=WatchSearchResponse)
async def watch_search(
    q: str = Query(..., min_length=1, max_length=120),
    limit: int = Query(default=10, ge=1, le=20),
    _: Optional[str] = Depends(verify_auth),
    stream_service: StreamProviderService = Depends(get_stream_service),
) -> WatchSearchResponse:
    """Search primary watch provider (anikoto.cz) merged with Kitsu metadata fallback."""
    return await stream_service.search(q, limit=limit)


@router.get("/episodes", response_model=WatchEpisodesResponse)
async def watch_episodes(
    slug: Optional[str] = Query(default=None, max_length=200),
    title: Optional[str] = Query(default=None, max_length=200),
    _: Optional[str] = Depends(verify_auth),
    stream_service: StreamProviderService = Depends(get_stream_service),
) -> WatchEpisodesResponse:
    """Resolve episode list by Anikoto slug or fallback title matching."""
    if not (slug and slug.strip()) and not (title and title.strip()):
        raise ValidationRuleError("Provide either 'slug' or 'title'.")
    return await stream_service.get_episodes(slug=slug, title=title)


@router.get("/resolve", response_model=WatchResolveResponse)
async def watch_resolve(
    slug: Optional[str] = Query(default=None, max_length=200),
    title: Optional[str] = Query(default=None, max_length=200),
    episode: int = Query(default=1, ge=1, le=5000),
    audio: Literal["sub", "dub"] = Query(default="sub"),
    _: Optional[str] = Depends(verify_auth),
    stream_service: StreamProviderService = Depends(get_stream_service),
) -> WatchResolveResponse:
    """Resolve normalized Server 1 / 2 / 3 streams or embeds for an episode."""
    if not (slug and slug.strip()) and not (title and title.strip()):
        raise ValidationRuleError("Provide either 'slug' or 'title'.")
    return await stream_service.resolve_episode(
        slug=slug, title=title, episode=episode, audio_type=audio
    )


@router.get("/proxy")
async def watch_stream_proxy(
    url: str = Query(..., min_length=10, max_length=2048),
    referer: Optional[str] = Query(default=None, max_length=500),
    _: Optional[str] = Depends(verify_auth),
) -> Response:
    """Optional HTTPS-only CORS proxy for direct HLS (.m3u8/.ts) and WebVTT (.vtt) tracks."""
    safe_url = _validate_public_https_url(url)
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Accept": "*/*",
    }
    safe_referer: Optional[str] = None
    if referer and referer.strip().startswith("https://"):
        safe_referer = _validate_public_https_url(referer)
        ref_parsed = urlparse(safe_referer)
        headers["Referer"] = safe_referer
        headers["Origin"] = f"{ref_parsed.scheme}://{ref_parsed.netloc}"

    try:
        async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
            resp = await client.get(safe_url, headers=headers)
    except httpx.RequestError as exc:
        raise CatalogProviderError(f"Stream proxy fetch failed: {exc}") from exc

    if resp.status_code >= 400:
        raise CatalogProviderError(f"Upstream media returned HTTP {resp.status_code}.")

    if len(resp.content) > _MAX_PROXY_BYTES:
        raise ValidationRuleError("Upstream media response exceeded proxy size limit.")

    ct = (resp.headers.get("content-type") or "application/octet-stream").split(";")[0].strip().lower()
    is_m3u8 = "mpegurl" in ct or urlparse(safe_url).path.lower().endswith(".m3u8")

    body: bytes
    if is_m3u8:
        rewritten = _rewrite_m3u8(resp.text, str(resp.url), safe_referer)
        body = rewritten.encode("utf-8")
        media_type = "application/vnd.apple.mpegurl"
    else:
        body = resp.content
        media_type = "text/vtt" if urlparse(safe_url).path.lower().endswith(".vtt") else ct

    return Response(
        content=body,
        media_type=media_type,
        headers={
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "public, max-age=120",
        },
    )
