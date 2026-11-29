"""MediaRepository implementation backed by Google Apps Script Web App (/exec)."""

import time
from datetime import datetime, timezone
from typing import Any, Dict, List

from app.core.config import Settings
from app.core.exceptions import ConfigurationError, OmniverseError
from app.domain.constants import FIRST_RECORD_ROW, LAST_RECORD_ROW, AnimeStatus
from app.repositories.apps_script_gateway import AppsScriptGateway
from app.repositories.base import MediaRepository
from app.schemas.anime import (
    AnimeBootstrapResponse,
    AnimeCreateRequest,
    AnimeEnrichResponse,
    AnimePatchRequest,
    AnimeRecord,
    CapacitySummary,
    DeleteResponse,
    KPISummary,
)
from app.schemas.catalog import CatalogItem
from app.schemas.health import (
    FormulaHealthDetail,
    HealthResponse,
    KPIHealthDetail,
    SheetHealthDetail,
)


def _validate_row_bounds(row_number: int) -> None:
    if row_number < FIRST_RECORD_ROW or row_number > LAST_RECORD_ROW:
        from app.core.exceptions import ValidationRuleError

        raise ValidationRuleError(
            f"row_number must be between {FIRST_RECORD_ROW} and {LAST_RECORD_ROW}."
        )


def _validate_episode_rules(
    status: AnimeStatus, ep_watching: int, ep_total: int
) -> None:
    from app.core.exceptions import ValidationRuleError

    if ep_watching < 0 or ep_total < 0:
        raise ValidationRuleError("Episode counts must be >= 0.")
    if ep_total == 0 and status != AnimeStatus.PLAN_TO_WATCH:
        raise ValidationRuleError(
            "episodes_in_season must be >= 1 unless status is 'Plan to Watch'."
        )
    if ep_total > 0 and ep_watching > ep_total:
        raise ValidationRuleError(
            f"episode_watching_now ({ep_watching}) cannot exceed episodes_in_season ({ep_total})."
        )


class AppsScriptAnimeRepository(MediaRepository):
    """Repository delegating Anime Watchlist operations to Google Apps Script /exec."""

    domain = "anime"

    def __init__(self, gateway: AppsScriptGateway, settings: Settings) -> None:
        self._gateway = gateway
        self._settings = settings

    def bootstrap(self) -> AnimeBootstrapResponse:
        data = self._gateway.call_post("bootstrap")
        kpis = KPISummary.model_validate(data.get("kpis") or {})
        records = [
            AnimeRecord.model_validate(item) for item in (data.get("records") or [])
        ]
        capacity = CapacitySummary.model_validate(
            data.get("capacity")
            or {
                "total_slots": 69,
                "used_slots": len(records),
                "remaining_slots": max(0, 69 - len(records)),
                "primary_used": 0,
                "primary_remaining": 50,
                "reserved_used": 0,
                "reserved_remaining": 19,
            }
        )
        fetched_raw = data.get("fetched_at")
        fetched_at = (
            datetime.fromisoformat(str(fetched_raw).replace("Z", "+00:00"))
            if fetched_raw
            else datetime.now(timezone.utc)
        )
        return AnimeBootstrapResponse(
            domain=self.domain,
            kpis=kpis,
            records=records,
            capacity=capacity,
            cached=False,
            fetched_at=fetched_at,
        )

    def create(self, payload: AnimeCreateRequest) -> AnimeRecord:
        _validate_episode_rules(
            payload.status, payload.episode_watching_now, payload.episodes_in_season
        )
        req_payload: Dict[str, Any] = {
            "name": payload.name,
            "status": payload.status.value,
            "episode_watching_now": payload.episode_watching_now,
            "episodes_in_season": payload.episodes_in_season,
            "genre": payload.genre,
            "platform": payload.platform,
            "rating": payload.rating,
            "notes": payload.notes,
            "franchise": payload.franchise,
            "catalogue_poster_url": payload.catalogue_poster_url,
            "catalogue_synopsis": payload.catalogue_synopsis,
            "catalogue_release_year": payload.catalogue_release_year,
            "catalogue_source_url": payload.catalogue_source_url,
        }
        data = self._gateway.call_post("add", req_payload)
        record_raw = data.get("record")
        if not isinstance(record_raw, dict):
            raise ConfigurationError(
                "Apps Script 'add' response did not include a valid 'record' object."
            )
        return AnimeRecord.model_validate(record_raw)

    def patch(self, row_number: int, payload: AnimePatchRequest) -> AnimeRecord:
        _validate_row_bounds(row_number)
        fields_set = payload.model_fields_set
        if (
            "episodes_in_season" in fields_set
            and payload.episodes_in_season == 0
            and "status" in fields_set
            and payload.status is not None
            and payload.status != AnimeStatus.PLAN_TO_WATCH
        ):
            from app.core.exceptions import ValidationRuleError

            raise ValidationRuleError(
                "episodes_in_season must be >= 1 unless status is 'Plan to Watch'."
            )
        if (
            payload.episode_delta is None
            and "episode_watching_now" in fields_set
            and payload.episode_watching_now is not None
            and "episodes_in_season" in fields_set
            and payload.episodes_in_season is not None
        ):
            _validate_episode_rules(
                payload.status or AnimeStatus.ONGOING,
                payload.episode_watching_now,
                payload.episodes_in_season,
            )

        req_payload: Dict[str, Any] = {
            "rowNumber": row_number,
            "expectedName": payload.expected_name,
        }
        if "name" in fields_set and payload.name is not None:
            req_payload["name"] = payload.name
        if "status" in fields_set and payload.status is not None:
            req_payload["status"] = payload.status.value
        if payload.episode_delta is not None:
            req_payload["episode_delta"] = payload.episode_delta
        elif "episode_watching_now" in fields_set and payload.episode_watching_now is not None:
            req_payload["episode_watching_now"] = payload.episode_watching_now
        if "episodes_in_season" in fields_set and payload.episodes_in_season is not None:
            req_payload["episodes_in_season"] = payload.episodes_in_season

        for optional_field in (
            "genre",
            "platform",
            "rating",
            "notes",
            "franchise",
            "catalogue_poster_url",
            "catalogue_synopsis",
            "catalogue_release_year",
            "catalogue_source_url",
        ):
            if optional_field in fields_set:
                req_payload[optional_field] = getattr(payload, optional_field)

        data = self._gateway.call_post("update", req_payload)
        record_raw = data.get("record")
        if not isinstance(record_raw, dict):
            raise ConfigurationError(
                "Apps Script 'update' response did not include a valid 'record' object."
            )
        return AnimeRecord.model_validate(record_raw)

    def delete(self, row_number: int, expected_name: str) -> DeleteResponse:
        _validate_row_bounds(row_number)
        data = self._gateway.call_post(
            "delete",
            {"rowNumber": row_number, "expectedName": expected_name},
        )
        cleared_cols: List[str] = list(
            data.get("cleared_columns")
            or ["A", "C", "D", "E", "H", "I", "J", "K", "L", "M", "N", "O", "P"]
        )
        return DeleteResponse(
            row_number=int(data.get("row_number") or row_number),
            cleared_name=str(data.get("cleared_name") or expected_name),
            cleared_columns=cleared_cols,
            message=str(
                data.get("message")
                or f"Cleared writable cells for row {row_number} via Apps Script."
            ),
        )

    def enrich(
        self,
        row_number: int,
        expected_name: str,
        item: CatalogItem,
        provider_name: str,
    ) -> AnimeEnrichResponse:
        _validate_row_bounds(row_number)
        data = self._gateway.call_post(
            "enrich",
            {
                "rowNumber": row_number,
                "expectedName": expected_name,
                "catalog_item": item.model_dump(),
            },
        )
        record_raw = data.get("record")
        if not isinstance(record_raw, dict):
            raise ConfigurationError(
                "Apps Script 'enrich' response did not include a valid 'record' object."
            )
        return AnimeEnrichResponse(
            record=AnimeRecord.model_validate(record_raw),
            enriched_fields=list(data.get("enriched_fields") or []),
            provider=str(data.get("provider") or provider_name),
            matched_title=data.get("matched_title") or item.title,
        )

    def diagnose_health(self) -> HealthResponse:
        now = datetime.now(timezone.utc)
        start = time.perf_counter()
        try:
            data = self._gateway.call_get("diagnostics")
            roundtrip_ms = round((time.perf_counter() - start) * 1000, 2)
        except (ConfigurationError, OmniverseError, Exception) as exc:
            roundtrip_ms = round((time.perf_counter() - start) * 1000, 2)
            return HealthResponse(
                status="unhealthy",
                http_status=200,
                app_name=self._settings.app_name,
                version=self._settings.app_version,
                auth_enabled=self._settings.auth_enabled,
                checked_at=now,
                sheet=SheetHealthDetail(
                    connected=False,
                    spreadsheet_id=self._settings.google_spreadsheet_id,
                    tab_name=self._settings.anime_sheet_tab,
                    latency_ms=roundtrip_ms,
                    error=str(exc) or type(exc).__name__,
                    diagnostic_hint=(
                        "Verify APPS_SCRIPT_WEB_APP_URL points to your latest deployed /exec Web App "
                        "(Execute as: Me, Who has access: Anyone) with doGet/doPost JSON support."
                    ),
                    credential_source="Google Apps Script Web App (/exec)",
                ),
                kpis=KPIHealthDetail(valid=False),
                formulas=FormulaHealthDetail(b9_valid=False, fg_healthy=False),
                capacity=None,
                active_domains=["anime"],
            )

        sheet_raw = data.get("sheet") or {}
        sheet_detail = SheetHealthDetail(
            connected=bool(sheet_raw.get("connected", True)),
            spreadsheet_id=str(
                sheet_raw.get("spreadsheet_id") or self._settings.google_spreadsheet_id
            ),
            tab_name=str(sheet_raw.get("tab_name") or self._settings.anime_sheet_tab),
            latency_ms=roundtrip_ms,
            error=sheet_raw.get("error"),
            diagnostic_hint=sheet_raw.get("diagnostic_hint"),
            credential_source=str(
                sheet_raw.get("credential_source")
                or "Google Apps Script Web App (/exec)"
            ),
        )
        kpis_detail = KPIHealthDetail.model_validate(data.get("kpis") or {"valid": False})
        formulas_detail = FormulaHealthDetail.model_validate(
            data.get("formulas") or {"b9_valid": False, "fg_healthy": False}
        )
        cap_raw = data.get("capacity")
        capacity = CapacitySummary.model_validate(cap_raw) if cap_raw else None
        status_val = data.get("status")
        if status_val not in ("healthy", "degraded", "unhealthy"):
            status_val = (
                "healthy"
                if (kpis_detail.valid and formulas_detail.b9_valid and formulas_detail.fg_healthy)
                else "degraded"
            )

        return HealthResponse(
            status=status_val,
            http_status=200,
            app_name=self._settings.app_name,
            version=self._settings.app_version,
            auth_enabled=self._settings.auth_enabled,
            checked_at=now,
            sheet=sheet_detail,
            kpis=kpis_detail,
            formulas=formulas_detail,
            capacity=capacity,
            active_domains=["anime"],
        )
