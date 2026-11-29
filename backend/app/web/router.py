"""Server-rendered Python UI routes powered by FastAPI + Jinja2."""

from pathlib import Path

from fastapi import APIRouter, Depends, Request
from fastapi.responses import HTMLResponse
from fastapi.templating import Jinja2Templates

from app.api.dependencies import get_tracker_service
from app.core.config import Settings, get_settings
from app.domain.constants import AnimeStatus
from app.services.tracker_service import MediaTrackerService

_TEMPLATES_DIR = Path(__file__).resolve().parents[1] / "templates"
templates = Jinja2Templates(directory=str(_TEMPLATES_DIR))

web_router = APIRouter(tags=["Web UI"])


@web_router.get("/", response_class=HTMLResponse, include_in_schema=False)
async def index_page(
    request: Request,
    settings: Settings = Depends(get_settings),
    service: MediaTrackerService = Depends(get_tracker_service),
) -> HTMLResponse:
    """Render the Python-driven mobile-first Anime Tracker UI."""
    use_apps_script = settings.storage_backend == "apps_script" or (
        settings.storage_backend == "auto"
        and bool(settings.apps_script_web_app_url.strip())
    )
    storage_mode = (
        "Google Apps Script (/exec)" if use_apps_script else "Google Sheets API"
    )
    domains = [d.model_dump() for d in service.list_domains().domains]
    return templates.TemplateResponse(
        request=request,
        name="index.html",
        context={
            "app_name": settings.app_name,
            "app_version": settings.app_version,
            "api_prefix": settings.api_v1_prefix,
            "storage_mode": storage_mode,
            "apps_script_configured": bool(settings.apps_script_web_app_url.strip()),
            "spreadsheet_id": settings.google_spreadsheet_id,
            "anime_tab": settings.anime_sheet_tab,
            "domains": domains,
            "statuses": [s.value for s in AnimeStatus],
        },
    )
