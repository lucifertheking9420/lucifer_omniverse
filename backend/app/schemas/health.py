"""Pydantic v2 schemas for /api/v1/health diagnostics."""

from datetime import datetime
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, Field

from app.schemas.anime import CapacitySummary


class SheetHealthDetail(BaseModel):
    connected: bool
    spreadsheet_id: str
    tab_name: str
    latency_ms: Optional[float] = None
    error: Optional[str] = None
    diagnostic_hint: Optional[str] = None
    credential_source: Optional[str] = None


class KPIHealthDetail(BaseModel):
    valid: bool
    missing_or_invalid: List[str] = Field(default_factory=list)
    values: Dict[str, str] = Field(default_factory=dict)


class FormulaHealthDetail(BaseModel):
    b9_valid: bool
    b9_regex_rules_count: int = 0
    fg_healthy: bool
    f9_present: bool = False
    g9_present: bool = False
    rows_missing_fg: List[int] = Field(default_factory=list)


class HealthResponse(BaseModel):
    status: Literal["healthy", "degraded", "unhealthy"]
    http_status: int = 200
    app_name: str
    version: str
    auth_enabled: bool
    checked_at: datetime
    sheet: SheetHealthDetail
    kpis: KPIHealthDetail
    formulas: FormulaHealthDetail
    capacity: Optional[CapacitySummary] = None
    active_domains: List[str] = Field(default_factory=list)
