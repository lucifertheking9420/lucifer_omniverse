"""Google Sheets repository for the Anime Watchlist tab with strict formula protection."""

import re
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from app.core.config import Settings
from app.core.exceptions import (
    ConfigurationError,
    DuplicateEntryError,
    OmniverseError,
    OptimisticLockError,
    ProtectedCellError,
    RowNotFoundError,
    SheetCapacityError,
    ValidationRuleError,
)
from app.domain.constants import (
    COL_CAT_POSTER,
    COL_CAT_SOURCE,
    COL_CAT_SYNOPSIS,
    COL_CAT_YEAR,
    COL_EP_TOTAL,
    COL_EP_WATCHING,
    COL_FRANCHISE,
    COL_GENRE,
    COL_INDEX_TO_LETTER,
    COL_NAME,
    COL_NOTES,
    COL_PLATFORM,
    COL_RATING,
    COL_STATUS,
    FIELD_TO_COL_LETTER,
    FIRST_RECORD_ROW,
    KPI_CELLS,
    LAST_RECORD_ROW,
    PRIMARY_END_ROW,
    PRIMARY_START_ROW,
    PROTECTED_COLUMN_LETTERS,
    RESERVED_END_ROW,
    RESERVED_START_ROW,
    TOTAL_CAPACITY,
    AnimeStatus,
)
from app.domain.formulas import (
    PosterRegexRule,
    extract_b9_regex_rules,
    resolve_poster_from_rules,
    shift_row_formula,
    validate_b9_formula,
    validate_fg_formulas,
)
from app.repositories.base import MediaRepository, SheetGateway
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

_COL_RANGE_RE = re.compile(r"([A-Z]+)[0-9]+(?::([A-Z]+)[0-9]+)?", re.IGNORECASE)

_STATUS_LOOKUP: Dict[str, AnimeStatus] = {s.value.lower(): s for s in AnimeStatus}


def _col_to_num(col: str) -> int:
    num = 0
    for ch in col.upper():
        num = num * 26 + (ord(ch) - ord("A") + 1)
    return num


def _assert_writable_ranges(ranges: List[str]) -> None:
    """Enforce that record writes/clears NEVER target protected columns B, F, or G."""
    for a1 in ranges:
        match = _COL_RANGE_RE.fullmatch(a1.strip())
        if not match:
            raise ProtectedCellError(f"Invalid or unsafe range '{a1}'.")
        start_col = match.group(1).upper()
        end_col = (match.group(2) or start_col).upper()
        start_idx = _col_to_num(start_col)
        end_idx = _col_to_num(end_col)
        for idx in range(start_idx, end_idx + 1):
            letter = COL_INDEX_TO_LETTER.get(idx, "")
            if letter in PROTECTED_COLUMN_LETTERS:
                raise ProtectedCellError(
                    f"Refused write/clear to protected column '{letter}' in range '{a1}'."
                )


def _cell_str(row: List[Any], col_1_idx: int) -> str:
    idx = col_1_idx - 1
    if idx >= len(row) or row[idx] is None:
        return ""
    return str(row[idx]).strip()


def _parse_int(val: Any, default: int = 0) -> int:
    if val is None or val == "":
        return default
    if isinstance(val, bool):
        return default
    if isinstance(val, (int, float)):
        return int(val)
    cleaned = str(val).strip().replace(",", "")
    if not cleaned:
        return default
    try:
        return int(float(cleaned))
    except ValueError:
        return default


def _parse_optional_int(val: Any) -> Optional[int]:
    if val is None or str(val).strip() == "":
        return None
    parsed = _parse_int(val, default=-1)
    return parsed if parsed >= 0 else None


def _parse_optional_float(val: Any) -> Optional[float]:
    if val is None:
        return None
    cleaned = str(val).strip().replace(",", "")
    if not cleaned:
        return None
    try:
        return float(cleaned)
    except ValueError:
        return None


def _parse_kpi_number(val: Any) -> Tuple[float, bool]:
    if val is None or str(val).strip() == "":
        return 0.0, False
    cleaned = str(val).strip().replace(",", "").rstrip("%")
    try:
        return float(cleaned), True
    except ValueError:
        return 0.0, False


def _parse_status(raw: str) -> AnimeStatus:
    normalized = raw.strip().lower()
    if normalized in _STATUS_LOOKUP:
        return _STATUS_LOOKUP[normalized]
    return AnimeStatus.PLAN_TO_WATCH


def _parse_progress_percent(raw_f: str, ep_watching: int, ep_total: int) -> float:
    if raw_f:
        cleaned = raw_f.strip()
        is_pct = cleaned.endswith("%")
        num_str = cleaned.rstrip("%").strip()
        try:
            val = float(num_str)
            if is_pct:
                return round(max(0.0, min(val, 100.0)), 1)
            if 0.0 <= val <= 1.0 and (ep_total == 0 or ep_watching <= ep_total):
                return round(val * 100.0, 1)
            return round(max(0.0, min(val, 100.0)), 1)
        except ValueError:
            pass
    if ep_total > 0:
        return round(min(100.0, max(0.0, (ep_watching / ep_total) * 100.0)), 1)
    return 0.0


def _validate_record_row(row_number: int) -> None:
    if row_number < FIRST_RECORD_ROW or row_number > LAST_RECORD_ROW:
        raise ValidationRuleError(
            f"row_number must be between {FIRST_RECORD_ROW} and {LAST_RECORD_ROW}."
        )


class GoogleSheetsAnimeRepository(MediaRepository):
    """Strict schema-enforcing repository for the 'Anime Watchlist' sheet tab."""

    domain = "anime"

    def __init__(self, gateway: SheetGateway, settings: Settings) -> None:
        self._gateway = gateway
        self._settings = settings

    def _validate_target_business_rules(
        self, status: AnimeStatus, ep_watching: int, ep_total: int
    ) -> None:
        if ep_watching < 0:
            raise ValidationRuleError("episode_watching_now must be >= 0.")
        if ep_total < 0:
            raise ValidationRuleError("episodes_in_season must be >= 0.")
        if ep_total == 0 and status != AnimeStatus.PLAN_TO_WATCH:
            raise ValidationRuleError(
                "episodes_in_season must be >= 1 unless status is 'Plan to Watch'."
            )
        if ep_total > 0 and ep_watching > ep_total:
            raise ValidationRuleError(
                f"episode_watching_now ({ep_watching}) cannot exceed episodes_in_season ({ep_total})."
            )

    def _row_to_record(
        self, row_number: int, row: List[Any], b9_rules: List[PosterRegexRule]
    ) -> Optional[AnimeRecord]:
        name = _cell_str(row, COL_NAME)
        if not name:
            return None

        status = _parse_status(_cell_str(row, COL_STATUS))
        ep_watching = max(0, _parse_int(_cell_str(row, COL_EP_WATCHING), 0))
        ep_total = max(0, _parse_int(_cell_str(row, COL_EP_TOTAL), 0))
        raw_progress = _cell_str(row, 6)
        progress_pct = _parse_progress_percent(raw_progress, ep_watching, ep_total)

        rating = _parse_optional_float(_cell_str(row, COL_RATING))
        if rating is not None:
            rating = max(0.0, min(10.0, round(rating, 2)))

        cat_poster = _cell_str(row, COL_CAT_POSTER) or None
        cat_source = _cell_str(row, COL_CAT_SOURCE) or None
        cat_year = _parse_optional_int(_cell_str(row, COL_CAT_YEAR))

        resolved_poster: Optional[str] = None
        poster_source: str = "none"
        if cat_poster:
            resolved_poster = cat_poster
            poster_source = "catalogue"
        else:
            fallback = resolve_poster_from_rules(name, b9_rules)
            if fallback:
                resolved_poster = fallback
                poster_source = "sheet_b9_rule"

        slot_tier = "reserved" if row_number >= RESERVED_START_ROW else "primary"

        return AnimeRecord(
            row_number=row_number,
            slot_tier=slot_tier,  # type: ignore[arg-type]
            name=name,
            status=status,
            episode_watching_now=ep_watching,
            episodes_in_season=ep_total,
            progress_percent=progress_pct,
            genre=_cell_str(row, COL_GENRE),
            platform=_cell_str(row, COL_PLATFORM),
            rating=rating,
            notes=_cell_str(row, COL_NOTES),
            franchise=_cell_str(row, COL_FRANCHISE),
            catalogue_poster_url=cat_poster,
            catalogue_synopsis=_cell_str(row, COL_CAT_SYNOPSIS),
            catalogue_release_year=cat_year,
            catalogue_source_url=cat_source,
            resolved_poster_url=resolved_poster,
            poster_source=poster_source,  # type: ignore[arg-type]
        )

    def _compute_capacity(self, populated_rows: List[int]) -> CapacitySummary:
        primary_total = PRIMARY_END_ROW - PRIMARY_START_ROW + 1
        reserved_total = RESERVED_END_ROW - RESERVED_START_ROW + 1
        primary_used = sum(
            1 for r in populated_rows if PRIMARY_START_ROW <= r <= PRIMARY_END_ROW
        )
        reserved_used = sum(
            1 for r in populated_rows if RESERVED_START_ROW <= r <= RESERVED_END_ROW
        )
        used = primary_used + reserved_used
        return CapacitySummary(
            total_slots=TOTAL_CAPACITY,
            used_slots=used,
            remaining_slots=TOTAL_CAPACITY - used,
            primary_used=primary_used,
            primary_remaining=primary_total - primary_used,
            reserved_used=reserved_used,
            reserved_remaining=reserved_total - reserved_used,
        )

    def _extract_kpis(
        self, kpi_batches: List[List[List[Any]]]
    ) -> Tuple[KPISummary, KPIHealthDetail]:
        keys = list(KPI_CELLS.keys())
        values: Dict[str, float] = {}
        raw: Dict[str, str] = {}
        invalid: List[str] = []

        for idx, key in enumerate(keys):
            cell_ref = KPI_CELLS[key]
            cell_matrix = kpi_batches[idx] if idx < len(kpi_batches) else []
            cell_val = cell_matrix[0][0] if cell_matrix and cell_matrix[0] else ""
            raw[cell_ref] = str(cell_val).strip() if cell_val is not None else ""
            num, ok = _parse_kpi_number(cell_val)
            values[key] = num
            if not ok:
                invalid.append(cell_ref)

        summary = KPISummary(
            total_seasons=values["total_seasons"],
            completed_anime=values["completed_anime"],
            episodes_watched=values["episodes_watched"],
            hours_watched=round(values["hours_watched"], 2),
            active_series=values["active_series"],
            average_rating=round(values["average_rating"], 2),
            raw=raw,
        )
        health = KPIHealthDetail(
            valid=len(invalid) == 0,
            missing_or_invalid=invalid,
            values=raw,
        )
        return summary, health

    def _fetch_b9_rules(self) -> Tuple[str, List[PosterRegexRule]]:
        formula_batches = self._gateway.batch_get(
            ["B9"], value_render_option="FORMULA"
        )
        b9_matrix = formula_batches[0] if formula_batches else []
        b9_formula = str(b9_matrix[0][0]) if b9_matrix and b9_matrix[0] else ""
        return b9_formula, extract_b9_regex_rules(b9_formula)

    def bootstrap(self) -> AnimeBootstrapResponse:
        kpi_ranges = list(KPI_CELLS.values())
        data_range = f"A{FIRST_RECORD_ROW}:P{LAST_RECORD_ROW}"
        batches = self._gateway.batch_get(
            [*kpi_ranges, data_range], value_render_option="FORMATTED_VALUE"
        )
        _, b9_rules = self._fetch_b9_rules()

        kpi_summary, _ = self._extract_kpis(batches[: len(kpi_ranges)])
        rows_matrix = batches[len(kpi_ranges)] if len(batches) > len(kpi_ranges) else []

        records: List[AnimeRecord] = []
        populated_row_numbers: List[int] = []
        for offset in range(TOTAL_CAPACITY):
            row_num = FIRST_RECORD_ROW + offset
            row_data = rows_matrix[offset] if offset < len(rows_matrix) else []
            record = self._row_to_record(row_num, row_data, b9_rules)
            if record is not None:
                records.append(record)
                populated_row_numbers.append(row_num)

        capacity = self._compute_capacity(populated_row_numbers)
        return AnimeBootstrapResponse(
            domain=self.domain,
            kpis=kpi_summary,
            records=records,
            capacity=capacity,
            cached=False,
            fetched_at=datetime.now(timezone.utc),
        )

    def _read_single_row(
        self, row_number: int, b9_rules: Optional[List[PosterRegexRule]] = None
    ) -> Tuple[List[Any], AnimeRecord]:
        _validate_record_row(row_number)
        row_range = f"A{row_number}:P{row_number}"
        batches = self._gateway.batch_get(
            [row_range], value_render_option="FORMATTED_VALUE"
        )
        row_matrix = batches[0] if batches else []
        row_data = row_matrix[0] if row_matrix else []
        if b9_rules is None:
            _, b9_rules = self._fetch_b9_rules()
        record = self._row_to_record(row_number, row_data, b9_rules)
        if record is None:
            raise RowNotFoundError(f"Row {row_number} is empty.")
        return row_data, record

    def _ensure_fg_formulas(
        self, target_row: int, fg_matrix: List[List[Any]]
    ) -> None:
        """If F or G in target_row is blank, copy relative formulas from F9:G9 first."""
        f9_row = fg_matrix[0] if len(fg_matrix) > 0 else []
        f9_formula = str(f9_row[0]).strip() if len(f9_row) > 0 and f9_row[0] else ""
        g9_formula = str(f9_row[1]).strip() if len(f9_row) > 1 and f9_row[1] else ""

        offset = target_row - FIRST_RECORD_ROW
        target_fg = fg_matrix[offset] if offset < len(fg_matrix) else []
        current_f = (
            str(target_fg[0]).strip() if len(target_fg) > 0 and target_fg[0] else ""
        )
        current_g = (
            str(target_fg[1]).strip() if len(target_fg) > 1 and target_fg[1] else ""
        )

        updates: List[Dict[str, Any]] = []
        if not current_f and f9_formula.startswith("="):
            updates.append(
                {
                    "range": f"F{target_row}",
                    "values": [[shift_row_formula(f9_formula, FIRST_RECORD_ROW, target_row)]],
                }
            )
        if not current_g and g9_formula.startswith("="):
            updates.append(
                {
                    "range": f"G{target_row}",
                    "values": [[shift_row_formula(g9_formula, FIRST_RECORD_ROW, target_row)]],
                }
            )

        if updates:
            self._gateway.batch_update(updates, value_input_option="USER_ENTERED")

    def create(self, payload: AnimeCreateRequest) -> AnimeRecord:
        self._validate_target_business_rules(
            payload.status, payload.episode_watching_now, payload.episodes_in_season
        )

        col_a_range = f"A{FIRST_RECORD_ROW}:A{LAST_RECORD_ROW}"
        fg_range = f"F{FIRST_RECORD_ROW}:G{LAST_RECORD_ROW}"

        val_batches = self._gateway.batch_get(
            [col_a_range], value_render_option="FORMATTED_VALUE"
        )
        formula_batches = self._gateway.batch_get(
            [fg_range, "B9"], value_render_option="FORMULA"
        )

        col_a_matrix = val_batches[0] if val_batches else []
        fg_matrix = formula_batches[0] if len(formula_batches) > 0 else []
        b9_matrix = formula_batches[1] if len(formula_batches) > 1 else []
        b9_formula = str(b9_matrix[0][0]) if b9_matrix and b9_matrix[0] else ""
        b9_rules = extract_b9_regex_rules(b9_formula)

        normalized_new = payload.name.strip().lower()
        empty_reserved: Optional[int] = None
        empty_primary: Optional[int] = None

        for offset in range(TOTAL_CAPACITY):
            row_num = FIRST_RECORD_ROW + offset
            row_vals = col_a_matrix[offset] if offset < len(col_a_matrix) else []
            cell_name = str(row_vals[0]).strip() if row_vals and row_vals[0] else ""
            if cell_name:
                if cell_name.lower() == normalized_new:
                    raise DuplicateEntryError(
                        f"Anime '{payload.name}' already exists at row {row_num}.",
                        context={"existing_row": row_num},
                    )
            else:
                if RESERVED_START_ROW <= row_num <= RESERVED_END_ROW and empty_reserved is None:
                    empty_reserved = row_num
                elif PRIMARY_START_ROW <= row_num <= PRIMARY_END_ROW and empty_primary is None:
                    empty_primary = row_num

        target_row = empty_reserved if empty_reserved is not None else empty_primary
        if target_row is None:
            raise SheetCapacityError(
                f"All {TOTAL_CAPACITY} slots (rows {FIRST_RECORD_ROW}-{LAST_RECORD_ROW}) are full."
            )

        # Ensure F and G formulas exist before writing record data
        self._ensure_fg_formulas(target_row, fg_matrix)

        cell_values: Dict[str, Any] = {
            "A": payload.name,
            "C": payload.status.value,
            "D": payload.episode_watching_now,
            "E": payload.episodes_in_season,
            "H": payload.genre,
            "I": payload.platform,
            "J": payload.rating if payload.rating is not None else "",
            "K": payload.notes,
            "L": payload.franchise,
            "M": payload.catalogue_poster_url or "",
            "N": payload.catalogue_synopsis,
            "O": payload.catalogue_release_year if payload.catalogue_release_year is not None else "",
            "P": payload.catalogue_source_url or "",
        }
        ranges = [f"{col}{target_row}" for col in cell_values]
        _assert_writable_ranges(ranges)

        updates = [
            {"range": f"{col}{target_row}", "values": [[val]]}
            for col, val in cell_values.items()
        ]
        self._gateway.batch_update(updates, value_input_option="USER_ENTERED")

        _, created = self._read_single_row(target_row, b9_rules=b9_rules)
        return created

    def patch(self, row_number: int, payload: AnimePatchRequest) -> AnimeRecord:
        _validate_record_row(row_number)
        _, b9_rules = self._fetch_b9_rules()
        _, current = self._read_single_row(row_number, b9_rules=b9_rules)

        if current.name.strip() != payload.expected_name.strip():
            raise OptimisticLockError(
                f"Row {row_number} holds '{current.name}', expected '{payload.expected_name}'.",
                context={
                    "row_number": row_number,
                    "actual_name": current.name,
                    "expected_name": payload.expected_name,
                },
            )

        fields_set = payload.model_fields_set
        new_name = payload.name if ("name" in fields_set and payload.name is not None) else current.name
        new_status = (
            payload.status if ("status" in fields_set and payload.status is not None) else current.status
        )
        new_ep_total = (
            payload.episodes_in_season
            if ("episodes_in_season" in fields_set and payload.episodes_in_season is not None)
            else current.episodes_in_season
        )

        if payload.episode_delta is not None:
            new_ep_watching = current.episode_watching_now + payload.episode_delta
        elif "episode_watching_now" in fields_set and payload.episode_watching_now is not None:
            new_ep_watching = payload.episode_watching_now
        else:
            new_ep_watching = current.episode_watching_now

        self._validate_target_business_rules(new_status, new_ep_watching, new_ep_total)

        if new_name.lower() != current.name.lower():
            col_a_batches = self._gateway.batch_get(
                [f"A{FIRST_RECORD_ROW}:A{LAST_RECORD_ROW}"],
                value_render_option="FORMATTED_VALUE",
            )
            col_a_matrix = col_a_batches[0] if col_a_batches else []
            for offset in range(TOTAL_CAPACITY):
                other_row = FIRST_RECORD_ROW + offset
                if other_row == row_number:
                    continue
                row_vals = col_a_matrix[offset] if offset < len(col_a_matrix) else []
                other_name = str(row_vals[0]).strip() if row_vals and row_vals[0] else ""
                if other_name.lower() == new_name.lower():
                    raise DuplicateEntryError(
                        f"Anime '{new_name}' already exists at row {other_row}."
                    )

        proposed: Dict[str, Tuple[Any, Any]] = {}
        if "name" in fields_set and payload.name is not None:
            proposed["name"] = (current.name, new_name)
        if "status" in fields_set and payload.status is not None:
            proposed["status"] = (current.status.value, new_status.value)
        if payload.episode_delta is not None or (
            "episode_watching_now" in fields_set and payload.episode_watching_now is not None
        ):
            proposed["episode_watching_now"] = (current.episode_watching_now, new_ep_watching)
        if "episodes_in_season" in fields_set and payload.episodes_in_season is not None:
            proposed["episodes_in_season"] = (current.episodes_in_season, new_ep_total)
        if "genre" in fields_set:
            proposed["genre"] = (current.genre, (payload.genre or "").strip())
        if "platform" in fields_set:
            proposed["platform"] = (current.platform, (payload.platform or "").strip())
        if "rating" in fields_set:
            proposed["rating"] = (
                current.rating if current.rating is not None else "",
                payload.rating if payload.rating is not None else "",
            )
        if "notes" in fields_set:
            proposed["notes"] = (current.notes, (payload.notes or "").strip())
        if "franchise" in fields_set:
            proposed["franchise"] = (current.franchise, (payload.franchise or "").strip())
        if "catalogue_poster_url" in fields_set:
            proposed["catalogue_poster_url"] = (
                current.catalogue_poster_url or "",
                payload.catalogue_poster_url or "",
            )
        if "catalogue_synopsis" in fields_set:
            proposed["catalogue_synopsis"] = (
                current.catalogue_synopsis,
                (payload.catalogue_synopsis or "").strip(),
            )
        if "catalogue_release_year" in fields_set:
            proposed["catalogue_release_year"] = (
                current.catalogue_release_year if current.catalogue_release_year is not None else "",
                payload.catalogue_release_year if payload.catalogue_release_year is not None else "",
            )
        if "catalogue_source_url" in fields_set:
            proposed["catalogue_source_url"] = (
                current.catalogue_source_url or "",
                payload.catalogue_source_url or "",
            )

        updates: List[Dict[str, Any]] = []
        ranges: List[str] = []
        for field_name, (old_val, new_val) in proposed.items():
            if old_val != new_val:
                col_letter = FIELD_TO_COL_LETTER[field_name]
                cell_ref = f"{col_letter}{row_number}"
                ranges.append(cell_ref)
                updates.append({"range": cell_ref, "values": [[new_val]]})

        if updates:
            _assert_writable_ranges(ranges)
            self._gateway.batch_update(updates, value_input_option="USER_ENTERED")

        _, updated = self._read_single_row(row_number, b9_rules=b9_rules)
        return updated

    def delete(self, row_number: int, expected_name: str) -> DeleteResponse:
        _validate_record_row(row_number)
        _, current = self._read_single_row(row_number, b9_rules=[])

        if current.name.strip() != expected_name.strip():
            raise OptimisticLockError(
                f"Row {row_number} holds '{current.name}', expected '{expected_name}'.",
                context={
                    "row_number": row_number,
                    "actual_name": current.name,
                    "expected_name": expected_name,
                },
            )

        clear_ranges = [
            f"A{row_number}",
            f"C{row_number}:E{row_number}",
            f"H{row_number}:P{row_number}",
        ]
        _assert_writable_ranges(clear_ranges)
        self._gateway.batch_clear(clear_ranges)

        return DeleteResponse(
            row_number=row_number,
            cleared_name=current.name,
            cleared_columns=["A", "C", "D", "E", "H", "I", "J", "K", "L", "M", "N", "O", "P"],
            message=f"Cleared writable cells for row {row_number} while preserving B, F, G formulas.",
        )

    def enrich(
        self,
        row_number: int,
        expected_name: str,
        item: CatalogItem,
        provider_name: str,
    ) -> AnimeEnrichResponse:
        _validate_record_row(row_number)
        _, b9_rules = self._fetch_b9_rules()
        _, current = self._read_single_row(row_number, b9_rules=b9_rules)

        if current.name.strip() != expected_name.strip():
            raise OptimisticLockError(
                f"Row {row_number} holds '{current.name}', expected '{expected_name}'.",
                context={
                    "row_number": row_number,
                    "actual_name": current.name,
                    "expected_name": expected_name,
                },
            )

        updates: List[Dict[str, Any]] = []
        ranges: List[str] = []
        enriched_fields: List[str] = []

        if not current.catalogue_poster_url and item.poster_url:
            cell_ref = f"M{row_number}"
            ranges.append(cell_ref)
            updates.append({"range": cell_ref, "values": [[item.poster_url]]})
            enriched_fields.append("catalogue_poster_url")

        if not current.catalogue_synopsis and item.synopsis:
            cell_ref = f"N{row_number}"
            ranges.append(cell_ref)
            updates.append({"range": cell_ref, "values": [[item.synopsis]]})
            enriched_fields.append("catalogue_synopsis")

        if current.catalogue_release_year is None and item.release_year is not None:
            cell_ref = f"O{row_number}"
            ranges.append(cell_ref)
            updates.append({"range": cell_ref, "values": [[item.release_year]]})
            enriched_fields.append("catalogue_release_year")

        if not current.catalogue_source_url and item.source_url:
            cell_ref = f"P{row_number}"
            ranges.append(cell_ref)
            updates.append({"range": cell_ref, "values": [[item.source_url]]})
            enriched_fields.append("catalogue_source_url")

        if updates:
            _assert_writable_ranges(ranges)
            self._gateway.batch_update(updates, value_input_option="USER_ENTERED")

        _, updated = self._read_single_row(row_number, b9_rules=b9_rules)
        return AnimeEnrichResponse(
            record=updated,
            enriched_fields=enriched_fields,
            provider=provider_name,
            matched_title=item.title,
        )

    def diagnose_health(self) -> HealthResponse:
        now = datetime.now(timezone.utc)
        start = time.perf_counter()
        kpi_ranges = list(KPI_CELLS.values())
        col_a_range = f"A{FIRST_RECORD_ROW}:A{LAST_RECORD_ROW}"
        fg_range = f"F{FIRST_RECORD_ROW}:G{LAST_RECORD_ROW}"

        try:
            value_batches = self._gateway.batch_get(
                [*kpi_ranges, col_a_range], value_render_option="FORMATTED_VALUE"
            )
            formula_batches = self._gateway.batch_get(
                ["B9", fg_range], value_render_option="FORMULA"
            )
            latency_ms = round((time.perf_counter() - start) * 1000, 2)
        except (ConfigurationError, OmniverseError, Exception) as exc:
            latency_ms = round((time.perf_counter() - start) * 1000, 2)
            err_msg = str(exc) or type(exc).__name__
            cred_source = getattr(self._gateway, "last_credential_source", None)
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
                    latency_ms=latency_ms,
                    error=err_msg,
                    diagnostic_hint=self._build_diagnostic_hint(exc),
                    credential_source=cred_source,
                ),
                kpis=KPIHealthDetail(valid=False),
                formulas=FormulaHealthDetail(b9_valid=False, fg_healthy=False),
                capacity=None,
                active_domains=["anime"],
            )

        _, kpi_health = self._extract_kpis(value_batches[: len(kpi_ranges)])
        col_a_matrix = value_batches[len(kpi_ranges)] if len(value_batches) > len(kpi_ranges) else []

        b9_matrix = formula_batches[0] if len(formula_batches) > 0 else []
        b9_formula = str(b9_matrix[0][0]) if b9_matrix and b9_matrix[0] else ""
        b9_rules = extract_b9_regex_rules(b9_formula)
        b9_valid = validate_b9_formula(b9_formula)

        fg_matrix = formula_batches[1] if len(formula_batches) > 1 else []
        f9_row = fg_matrix[0] if len(fg_matrix) > 0 else []
        f9_str = str(f9_row[0]).strip() if len(f9_row) > 0 and f9_row[0] else ""
        g9_str = str(f9_row[1]).strip() if len(f9_row) > 1 and f9_row[1] else ""
        f9_ok, g9_ok = validate_fg_formulas(f9_str, g9_str, FIRST_RECORD_ROW)

        populated_rows: List[int] = []
        rows_missing_fg: List[int] = []
        for offset in range(TOTAL_CAPACITY):
            row_num = FIRST_RECORD_ROW + offset
            row_a = col_a_matrix[offset] if offset < len(col_a_matrix) else []
            has_name = bool(row_a and str(row_a[0]).strip())
            if has_name:
                populated_rows.append(row_num)
                fg_row = fg_matrix[offset] if offset < len(fg_matrix) else []
                f_str = str(fg_row[0]).strip() if len(fg_row) > 0 and fg_row[0] else ""
                g_str = str(fg_row[1]).strip() if len(fg_row) > 1 and fg_row[1] else ""
                f_ok, g_ok = validate_fg_formulas(f_str, g_str, row_num)
                if not (f_ok and g_ok):
                    rows_missing_fg.append(row_num)

        capacity = self._compute_capacity(populated_rows)
        fg_healthy = f9_ok and g9_ok and len(rows_missing_fg) == 0
        overall_status = (
            "healthy" if (kpi_health.valid and b9_valid and fg_healthy) else "degraded"
        )

        cred_source = getattr(self._gateway, "last_credential_source", None)
        return HealthResponse(
            status=overall_status,  # type: ignore[arg-type]
            http_status=200,
            app_name=self._settings.app_name,
            version=self._settings.app_version,
            auth_enabled=self._settings.auth_enabled,
            checked_at=now,
            sheet=SheetHealthDetail(
                connected=True,
                spreadsheet_id=self._settings.google_spreadsheet_id,
                tab_name=self._settings.anime_sheet_tab,
                latency_ms=latency_ms,
                credential_source=cred_source,
            ),
            kpis=kpi_health,
            formulas=FormulaHealthDetail(
                b9_valid=b9_valid,
                b9_regex_rules_count=len(b9_rules),
                fg_healthy=fg_healthy,
                f9_present=f9_ok,
                g9_present=g9_ok,
                rows_missing_fg=rows_missing_fg,
            ),
            capacity=capacity,
            active_domains=["anime"],
        )

    def _build_diagnostic_hint(self, exc: Exception) -> str:
        msg = str(exc).lower()
        exc_name = type(exc).__name__.lower()
        if "credentials" in msg or "google_service_account" in msg or isinstance(exc, ConfigurationError):
            return (
                "In Render -> Environment, paste the full Google service-account JSON "
                "into GOOGLE_SERVICE_ACCOUNT_JSON (or base64 into GOOGLE_SERVICE_ACCOUNT_BASE64, "
                "or Secret File /etc/secrets/credentials.json), and share the sheet with client_email."
            )
        if "worksheet" in msg or "worksheetnotfound" in exc_name:
            return (
                f"Verify tab '{self._settings.anime_sheet_tab}' exists in spreadsheet "
                f"'{self._settings.google_spreadsheet_id}'."
            )
        if "403" in msg or "permission" in msg or "404" in msg or "notfound" in exc_name:
            return (
                f"Share spreadsheet '{self._settings.google_spreadsheet_id}' as Editor "
                "with the Google service account client_email."
            )
        return "Check backend logs, Google Sheets API quota, and network connectivity."
