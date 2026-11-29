"""Anime domain endpoints (/api/v1/anime)."""

from typing import Optional

from fastapi import APIRouter, Body, Depends, Query, status

from app.api.dependencies import get_tracker_service
from app.core.exceptions import ValidationRuleError
from app.core.security import verify_auth
from app.schemas.anime import (
    AnimeBootstrapResponse,
    AnimeCreateRequest,
    AnimeDeleteRequest,
    AnimeEnrichRequest,
    AnimeEnrichResponse,
    AnimePatchRequest,
    AnimeRecord,
    DeleteResponse,
)
from app.services.tracker_service import MediaTrackerService

router = APIRouter(prefix="/anime", tags=["Anime"])


@router.get("/bootstrap", response_model=AnimeBootstrapResponse)
async def bootstrap_anime(
    refresh: bool = Query(default=False, description="Bypass short TTL cache."),
    _: Optional[str] = Depends(verify_auth),
    service: MediaTrackerService = Depends(get_tracker_service),
) -> AnimeBootstrapResponse:
    """Fetch KPI summary (A5:J5) and populated watchlist records (rows 9-77)."""
    return await service.bootstrap("anime", bypass_cache=refresh)


@router.post("", response_model=AnimeRecord, status_code=status.HTTP_201_CREATED)
async def create_anime(
    payload: AnimeCreateRequest,
    _: Optional[str] = Depends(verify_auth),
    service: MediaTrackerService = Depends(get_tracker_service),
) -> AnimeRecord:
    """Add a new anime entry into the first safe empty slot (59-77 prioritized)."""
    return await service.create_record(payload, domain="anime")


@router.patch("/{row_number}", response_model=AnimeRecord)
async def patch_anime(
    row_number: int,
    payload: AnimePatchRequest,
    _: Optional[str] = Depends(verify_auth),
    service: MediaTrackerService = Depends(get_tracker_service),
) -> AnimeRecord:
    """Update only modified writable cells after optimistic expected_name verification."""
    return await service.patch_record(row_number, payload, domain="anime")


@router.delete("/{row_number}", response_model=DeleteResponse)
async def delete_anime(
    row_number: int,
    expected_name: Optional[str] = Query(default=None),
    body: Optional[AnimeDeleteRequest] = Body(default=None),
    _: Optional[str] = Depends(verify_auth),
    service: MediaTrackerService = Depends(get_tracker_service),
) -> DeleteResponse:
    """Clear writable cells (A, C:E, H:P) for a row after verifying expected_name."""
    resolved_name = (expected_name or (body.expected_name if body else "") or "").strip()
    if not resolved_name:
        raise ValidationRuleError(
            "expected_name query parameter or JSON body is required for safe deletion."
        )
    return await service.delete_record(row_number, resolved_name, domain="anime")


@router.post("/{row_number}/enrich", response_model=AnimeEnrichResponse)
async def enrich_anime(
    row_number: int,
    payload: AnimeEnrichRequest,
    _: Optional[str] = Depends(verify_auth),
    service: MediaTrackerService = Depends(get_tracker_service),
) -> AnimeEnrichResponse:
    """Auto-fill empty M:P metadata columns from Kitsu without overwriting user data."""
    return await service.enrich_record(row_number, payload, domain="anime")
