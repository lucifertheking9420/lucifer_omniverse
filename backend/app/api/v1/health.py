"""Health diagnostics endpoint."""

from fastapi import APIRouter, Depends

from app.api.dependencies import get_tracker_service
from app.schemas.health import HealthResponse
from app.services.tracker_service import MediaTrackerService

router = APIRouter(tags=["Health"])


@router.get("/health", response_model=HealthResponse)
async def get_health(
    service: MediaTrackerService = Depends(get_tracker_service),
) -> HealthResponse:
    """Run live diagnostics on Google Sheets connectivity, KPIs, formulas, and capacity."""
    return await service.health("anime")
