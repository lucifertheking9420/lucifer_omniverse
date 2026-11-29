"""Omniverse media domain registry endpoints."""

from fastapi import APIRouter, Depends

from app.api.dependencies import get_tracker_service
from app.core.security import verify_auth
from app.schemas.catalog import DomainsResponse
from app.services.tracker_service import MediaTrackerService

router = APIRouter(tags=["Domains"])


@router.get("/domains", response_model=DomainsResponse)
async def list_domains(
    _: str | None = Depends(verify_auth),
    service: MediaTrackerService = Depends(get_tracker_service),
) -> DomainsResponse:
    """List registered media domains and availability status."""
    return service.list_domains()
