"""Health diagnostics endpoint."""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends

from app.api.dependencies import get_tracker_service
from app.core.config import get_settings
from app.schemas.health import (
    FormulaHealthDetail,
    HealthResponse,
    KPIHealthDetail,
    SheetHealthDetail,
)
from app.services.tracker_service import MediaTrackerService

router = APIRouter(tags=["Health"])


@router.get("/health", response_model=HealthResponse)
async def get_health(
    service: MediaTrackerService = Depends(get_tracker_service),
) -> HealthResponse:
    """Run live diagnostics on Google Sheets connectivity, KPIs, formulas, and capacity."""
    try:
        return await service.health("anime")
    except Exception as exc:  # pragma: no cover - defensive fallback
        settings = get_settings()
        return HealthResponse(
            status="unhealthy",
            http_status=500,
            app_name=settings.app_name,
            version=settings.app_version,
            auth_enabled=settings.auth_enabled,
            checked_at=datetime.now(timezone.utc),
            sheet=SheetHealthDetail(
                connected=False,
                spreadsheet_id=settings.google_spreadsheet_id,
                tab_name=settings.anime_sheet_tab,
                error=str(exc) or type(exc).__name__,
                diagnostic_hint="Unexpected diagnostics failure; inspect backend logs.",
            ),
            kpis=KPIHealthDetail(valid=False),
            formulas=FormulaHealthDetail(b9_valid=False, fg_healthy=False),
            capacity=None,
            active_domains=["anime"],
        )
