"""Pydantic v2 schemas for the Anime domain."""

from datetime import datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.domain.constants import FIRST_RECORD_ROW, LAST_RECORD_ROW, AnimeStatus


def _strip_optional(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    cleaned = value.strip()
    return cleaned if cleaned else None


def _validate_https_url(value: Optional[str], field_name: str) -> Optional[str]:
    cleaned = _strip_optional(value)
    if cleaned is None:
        return None
    if not cleaned.startswith("https://"):
        raise ValueError(f"{field_name} must be a valid HTTPS URL (starting with https://).")
    return cleaned


class KPISummary(BaseModel):
    """Read-only KPI metrics from cells A5, B5, D5, F5, H5, J5."""

    total_seasons: float = 0
    completed_anime: float = 0
    episodes_watched: float = 0
    hours_watched: float = 0.0
    active_series: float = 0
    average_rating: float = 0.0
    raw: dict[str, str] = Field(default_factory=dict)


class CapacitySummary(BaseModel):
    """Remaining row capacity across rows 9-77."""

    total_slots: int
    used_slots: int
    remaining_slots: int
    primary_used: int
    primary_remaining: int
    reserved_used: int
    reserved_remaining: int


class AnimeRecord(BaseModel):
    """Normalized representation of one Anime Watchlist row (rows 9-77)."""

    row_number: int = Field(..., ge=FIRST_RECORD_ROW, le=LAST_RECORD_ROW)
    slot_tier: Literal["primary", "reserved"]
    name: str
    status: AnimeStatus
    episode_watching_now: int = Field(..., ge=0)
    episodes_in_season: int = Field(..., ge=0)
    progress_percent: float = Field(..., ge=0.0)
    genre: str = ""
    platform: str = ""
    rating: Optional[float] = Field(default=None, ge=0.0, le=10.0)
    notes: str = ""
    franchise: str = ""
    catalogue_poster_url: Optional[str] = None
    catalogue_synopsis: str = ""
    catalogue_release_year: Optional[int] = None
    catalogue_source_url: Optional[str] = None
    resolved_poster_url: Optional[str] = None
    poster_source: Literal["catalogue", "sheet_b9_rule", "none"] = "none"


class AnimeBootstrapResponse(BaseModel):
    """Combined KPI + records payload for fast initial app load."""

    domain: str = "anime"
    kpis: KPISummary
    records: List[AnimeRecord]
    capacity: CapacitySummary
    cached: bool = False
    fetched_at: datetime


class AnimeCreateRequest(BaseModel):
    """Validated payload for creating a new anime entry."""

    model_config = ConfigDict(populate_by_name=True)

    name: str = Field(..., min_length=1, max_length=200)
    status: AnimeStatus = AnimeStatus.PLAN_TO_WATCH
    episode_watching_now: int = Field(default=0, ge=0)
    episodes_in_season: int = Field(default=0, ge=0)
    genre: str = ""
    platform: str = ""
    rating: Optional[float] = Field(default=None, ge=0.0, le=10.0)
    notes: str = ""
    franchise: str = ""
    catalogue_poster_url: Optional[str] = None
    catalogue_synopsis: str = ""
    catalogue_release_year: Optional[int] = Field(default=None, ge=1900, le=2100)
    catalogue_source_url: Optional[str] = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Anime name cannot be blank.")
        return cleaned

    @field_validator("genre", "platform", "notes", "franchise", "catalogue_synopsis")
    @classmethod
    def strip_text(cls, v: str) -> str:
        return v.strip()

    @field_validator("catalogue_poster_url")
    @classmethod
    def validate_poster_url(cls, v: Optional[str]) -> Optional[str]:
        return _validate_https_url(v, "catalogue_poster_url")

    @field_validator("catalogue_source_url")
    @classmethod
    def validate_source_url(cls, v: Optional[str]) -> Optional[str]:
        return _validate_https_url(v, "catalogue_source_url")

    @model_validator(mode="after")
    def validate_episode_rules(self) -> "AnimeCreateRequest":
        if self.episodes_in_season == 0 and self.status != AnimeStatus.PLAN_TO_WATCH:
            raise ValueError(
                "episodes_in_season must be >= 1 unless status is 'Plan to Watch'."
            )
        if self.episodes_in_season > 0 and self.episode_watching_now > self.episodes_in_season:
            raise ValueError(
                "episode_watching_now cannot exceed episodes_in_season."
            )
        return self


class AnimePatchRequest(BaseModel):
    """Cell-level partial update with mandatory optimistic lock."""

    model_config = ConfigDict(populate_by_name=True)

    expected_name: str = Field(..., alias="expectedName", min_length=1)
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    status: Optional[AnimeStatus] = None
    episode_watching_now: Optional[int] = Field(default=None, ge=0)
    episode_delta: Optional[int] = Field(default=None)
    episodes_in_season: Optional[int] = Field(default=None, ge=0)
    genre: Optional[str] = None
    platform: Optional[str] = None
    rating: Optional[float] = Field(default=None, ge=0.0, le=10.0)
    notes: Optional[str] = None
    franchise: Optional[str] = None
    catalogue_poster_url: Optional[str] = None
    catalogue_synopsis: Optional[str] = None
    catalogue_release_year: Optional[int] = Field(default=None, ge=1900, le=2100)
    catalogue_source_url: Optional[str] = None

    @field_validator("expected_name")
    @classmethod
    def validate_expected_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("expected_name is required for optimistic row verification.")
        return cleaned

    @field_validator("name")
    @classmethod
    def validate_optional_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Anime name cannot be blank.")
        return cleaned

    @field_validator("catalogue_poster_url")
    @classmethod
    def validate_poster_url(cls, v: Optional[str]) -> Optional[str]:
        return _validate_https_url(v, "catalogue_poster_url")

    @field_validator("catalogue_source_url")
    @classmethod
    def validate_source_url(cls, v: Optional[str]) -> Optional[str]:
        return _validate_https_url(v, "catalogue_source_url")

    @model_validator(mode="after")
    def validate_patch_consistency(self) -> "AnimePatchRequest":
        if (
            self.episode_delta is not None
            and "episode_watching_now" in self.model_fields_set
            and self.episode_watching_now is not None
        ):
            raise ValueError(
                "Provide either episode_watching_now or episode_delta, not both."
            )
        if self.episode_delta == 0:
            raise ValueError("episode_delta cannot be 0.")
        return self


class AnimeDeleteRequest(BaseModel):
    """Safe delete payload carrying optimistic lock."""

    model_config = ConfigDict(populate_by_name=True)

    expected_name: str = Field(..., alias="expectedName", min_length=1)

    @field_validator("expected_name")
    @classmethod
    def clean_expected_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("expected_name cannot be blank.")
        return cleaned


class DeleteResponse(BaseModel):
    row_number: int
    cleared_name: str
    cleared_columns: List[str]
    message: str


class AnimeEnrichRequest(BaseModel):
    """Request to enrich empty M:P metadata columns from catalog provider."""

    model_config = ConfigDict(populate_by_name=True)

    expected_name: str = Field(..., alias="expectedName", min_length=1)
    external_id: Optional[str] = None
    query: Optional[str] = None

    @field_validator("expected_name")
    @classmethod
    def clean_expected_name(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("expected_name cannot be blank.")
        return cleaned


class AnimeEnrichResponse(BaseModel):
    record: AnimeRecord
    enriched_fields: List[str]
    provider: str
    matched_title: Optional[str] = None
