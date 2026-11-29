"""Abstract interface for modular streaming/watch providers (Anime, Movies, etc.)."""

from abc import ABC, abstractmethod
from typing import List, Literal

from app.schemas.watch import (
    WatchEpisodesResponse,
    WatchResolveResponse,
    WatchSearchItem,
)


class BaseStreamProvider(ABC):
    """Interface that watch/stream providers implement for modular registration."""

    provider_name: str
    domain: str

    @abstractmethod
    async def search(self, query: str, limit: int = 10) -> List[WatchSearchItem]:
        """Search the stream provider for watchable titles and slugs."""

    @abstractmethod
    async def get_episodes(self, slug: str) -> WatchEpisodesResponse:
        """Fetch anime details and normalized episode list for a provider slug."""

    @abstractmethod
    async def resolve_episode(
        self,
        slug: str,
        episode: int,
        audio_type: Literal["sub", "dub"] = "sub",
    ) -> WatchResolveResponse:
        """Resolve normalized Server 1 / Server 2 / Server 3 sources for an episode."""
