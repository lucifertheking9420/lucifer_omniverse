"""Pydantic v2 schemas for universal watch search and multi-server stream resolution."""

from typing import List, Literal, Optional

from pydantic import BaseModel, Field


class WatchSubtitleTrack(BaseModel):
    """WebVTT caption/subtitle track."""

    url: str
    label: str
    lang: str = "en"
    default: bool = False


class WatchServerSource(BaseModel):
    """Normalized playback server option (Server 1, Server 2, Server 3)."""

    server_rank: int = Field(..., ge=1)
    server_label: str
    provider_server_name: str
    audio_type: Literal["sub", "dub"] = "sub"
    link_id: str = ""
    playback_mode: Literal["hls", "mp4", "embed"] = "embed"
    stream_url: Optional[str] = None
    embed_url: Optional[str] = None
    referer: Optional[str] = None
    requires_proxy: bool = False
    healthy: bool = True
    health_note: Optional[str] = None
    subtitles: List[WatchSubtitleTrack] = Field(default_factory=list)


class WatchEpisodeSummary(BaseModel):
    """Normalized episode entry for an anime watch page."""

    episode_number: int = Field(..., ge=1)
    title: Optional[str] = None
    episode_id: str = ""
    sub_available: bool = True
    dub_available: bool = False
    servers_token: str = ""


class WatchSearchItem(BaseModel):
    """Combined watch + metadata search result for universal discovery."""

    external_id: str = ""
    provider: str = "anikoto"
    domain: str = "anime"
    title: str
    subtitle: Optional[str] = None
    slug: Optional[str] = None
    watch_url: Optional[str] = None
    anime_id: Optional[str] = None
    poster_url: Optional[str] = None
    synopsis: str = ""
    release_year: Optional[int] = None
    episode_count: Optional[int] = None
    rating: Optional[float] = None
    genres: List[str] = Field(default_factory=list)
    source_url: Optional[str] = None
    sub_available: bool = True
    dub_available: bool = False
    watch_available: bool = True


class WatchSearchResponse(BaseModel):
    """Universal search results combining primary watch provider + Kitsu metadata."""

    query: str
    provider: str
    watch_provider_error: Optional[str] = None
    results: List[WatchSearchItem] = Field(default_factory=list)


class WatchEpisodesResponse(BaseModel):
    """Episode list for a resolved anime slug."""

    slug: str
    title: str
    anime_id: str
    poster_url: Optional[str] = None
    total_episodes: int = 0
    episodes: List[WatchEpisodeSummary] = Field(default_factory=list)
    cached: bool = False


class WatchResolveResponse(BaseModel):
    """Resolved playback servers and metadata for a specific episode."""

    slug: str
    title: str
    anime_id: str
    poster_url: Optional[str] = None
    episode: int = Field(..., ge=1)
    audio_type: Literal["sub", "dub"] = "sub"
    available_audio_types: List[Literal["sub", "dub"]] = Field(default_factory=lambda: ["sub"])
    total_episodes: int = 0
    episodes: List[WatchEpisodeSummary] = Field(default_factory=list)
    servers: List[WatchServerSource] = Field(default_factory=list)
    intro: Optional[List[int]] = None
    outro: Optional[List[int]] = None
    source_page_url: str
    cached: bool = False
