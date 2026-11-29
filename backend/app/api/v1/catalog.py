"""External metadata catalog search endpoint (/api/v1/catalog)."""

from typing import Optional

from fastapi import APIRouter, Depends, Query

from app.api.dependencies import get_tracker_service
from app.core.security import verify_auth
from app.schemas.catalog import CatalogSearchResponse
from app.services.tracker_service import MediaTrackerService

router = APIRouter(prefix="/catalog", tags=["Catalog"])


@router.get("/search", response_model=CatalogSearchResponse)
async def search_catalog(
    q: str = Query(..., min_length=1, max_length=120, description="Search query"),
    domain: str = Query(default="anime", description="Target Omniverse domain"),
    limit: int = Query(default=10, ge=1, le=20),
    _: Optional[str] = Depends(verify_auth),
    service: MediaTrackerService = Depends(get_tracker_service),
) -> CatalogSearchResponse:
    """Search external metadata adapter (Kitsu for anime, TMDB stub for movies)."""
    return await service.search_catalog(query=q, domain=domain, limit=limit)
