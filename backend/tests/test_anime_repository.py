"""Integration tests for GoogleSheetsAnimeRepository schema & formula safety rules."""

import pytest

from app.core.config import Settings
from app.core.exceptions import (
    DuplicateEntryError,
    OptimisticLockError,
    RowNotFoundError,
    SheetCapacityError,
    ValidationRuleError,
)
from app.domain.constants import AnimeStatus
from app.repositories.anime_sheets_repo import GoogleSheetsAnimeRepository
from app.schemas.anime import AnimeCreateRequest, AnimePatchRequest
from app.schemas.catalog import CatalogItem
from tests.fakes import FakeSheetGateway


def _make_repo(gateway: FakeSheetGateway) -> GoogleSheetsAnimeRepository:
    settings = Settings(
        google_spreadsheet_id="test_sheet_id",
        anime_sheet_tab="Anime Watchlist",
    )
    return GoogleSheetsAnimeRepository(gateway=gateway, settings=settings)


def test_bootstrap_kpis_records_and_poster_resolution() -> None:
    gw = FakeSheetGateway()
    repo = _make_repo(gw)
    boot = repo.bootstrap()

    assert boot.kpis.total_seasons == 12
    assert boot.kpis.completed_anime == 7
    assert boot.kpis.episodes_watched == 184
    assert boot.kpis.hours_watched == 73.6
    assert boot.kpis.active_series == 3
    assert boot.kpis.average_rating == 8.75

    assert len(boot.records) == 2
    # Row 9 has empty Col M -> falls back to B9 REGEXMATCH rule
    r9 = boot.records[0]
    assert r9.row_number == 9
    assert r9.poster_source == "sheet_b9_rule"
    assert r9.resolved_poster_url == "https://cdn.example.com/frieren.jpg"
    assert r9.progress_percent == 100.0

    # Row 10 has Col M populated -> takes precedence over B9 rule
    r10 = boot.records[1]
    assert r10.row_number == 10
    assert r10.poster_source == "catalogue"
    assert r10.resolved_poster_url == "https://media.kitsu.app/solo-leveling.jpg"
    assert boot.capacity.used_slots == 2
    assert boot.capacity.remaining_slots == 67


def test_create_prioritizes_reserved_rows_and_copies_fg_formulas_first() -> None:
    gw = FakeSheetGateway()
    repo = _make_repo(gw)

    # Reserved row 59 starts with blank F59/G59
    assert (59, 6) not in gw.cells
    assert (59, 7) not in gw.cells

    created = repo.create(
        AnimeCreateRequest(
            name="Dandadan",
            status=AnimeStatus.ONGOING,
            episode_watching_now=4,
            episodes_in_season=12,
            genre="Action, Comedy",
            platform="Netflix",
            rating=8.8,
        )
    )

    assert created.row_number == 59
    assert created.slot_tier == "reserved"
    assert created.progress_percent == 33.3

    # Verify F59 and G59 formulas were written first with shifted row refs
    assert gw.cells[(59, 6)] == "=IF(E59>0, D59/E59, 0)"
    assert (
        gw.cells[(59, 7)]
        == '=IF(E59>0, SPARKLINE(D59, {"charttype","bar";"max",E59}), "")'
    )
    # Verify Col B was NEVER written
    assert (59, 2) not in gw.cells
    # Verify F/G write occurred before data write
    first_call_ranges = [item["range"] for item in gw.update_calls[0]]
    assert set(first_call_ranges) == {"F59", "G59"}
    second_call_ranges = {item["range"] for item in gw.update_calls[1]}
    assert "B59" not in second_call_ranges
    assert "F59" not in second_call_ranges
    assert "G59" not in second_call_ranges


def test_create_falls_back_to_primary_when_reserved_full_and_rejects_duplicates() -> None:
    gw = FakeSheetGateway()
    gw.fill_all_reserved_rows()
    repo = _make_repo(gw)

    # Duplicate rejection (case-insensitive)
    with pytest.raises(DuplicateEntryError):
        repo.create(
            AnimeCreateRequest(
                name="  solo leveling ",
                status=AnimeStatus.ONGOING,
                episode_watching_now=1,
                episodes_in_season=12,
            )
        )

    created = repo.create(
        AnimeCreateRequest(
            name="Kaiju No. 8",
            status=AnimeStatus.PLAN_TO_WATCH,
            episode_watching_now=0,
            episodes_in_season=0,
        )
    )
    assert created.row_number == 11
    assert created.slot_tier == "primary"


def test_create_raises_when_all_69_slots_full() -> None:
    gw = FakeSheetGateway(populate_full_primary=True)
    gw.fill_all_reserved_rows()
    repo = _make_repo(gw)

    with pytest.raises(SheetCapacityError):
        repo.create(
            AnimeCreateRequest(
                name="Overflow Anime",
                status=AnimeStatus.PLAN_TO_WATCH,
                episode_watching_now=0,
                episodes_in_season=0,
            )
        )


def test_patch_cell_level_only_and_optimistic_lock() -> None:
    gw = FakeSheetGateway()
    repo = _make_repo(gw)

    # Mismatched expected_name -> 409 OptimisticLockError
    with pytest.raises(OptimisticLockError):
        repo.patch(
            10,
            AnimePatchRequest(expected_name="Wrong Name", episode_delta=1),
        )

    # Empty row -> 404 RowNotFoundError
    with pytest.raises(RowNotFoundError):
        repo.patch(
            20,
            AnimePatchRequest(expected_name="Anything", episode_delta=1),
        )

    # Quick +1 episode update should write ONLY D10!
    gw.update_calls.clear()
    updated = repo.patch(
        10,
        AnimePatchRequest(expected_name="Solo Leveling", episode_delta=1),
    )
    assert updated.episode_watching_now == 8
    assert len(gw.update_calls) == 1
    assert gw.update_calls[0] == [{"range": "D10", "values": [[8]]}]

    # Exceeding episodes_in_season -> ValidationRuleError
    with pytest.raises(ValidationRuleError):
        repo.patch(
            10,
            AnimePatchRequest(expected_name="Solo Leveling", episode_watching_now=99),
        )


def test_delete_clears_only_writable_columns_preserving_bfg() -> None:
    gw = FakeSheetGateway()
    repo = _make_repo(gw)

    with pytest.raises(OptimisticLockError):
        repo.delete(9, "Not Frieren")

    res = repo.delete(9, "Frieren: Beyond Journey's End")
    assert res.row_number == 9
    assert gw.clear_calls == [["A9", "C9:E9", "H9:P9"]]

    # B9, F9, G9 formulas remain intact!
    assert gw.cells[(9, 2)].startswith("=MAP(")
    assert gw.cells[(9, 6)] == "=IF(E9>0, D9/E9, 0)"
    assert gw.cells[(9, 7)].startswith("=IF(E9>0, SPARKLINE(")
    assert (9, 1) not in gw.cells


def test_enrich_fills_only_empty_mp_columns() -> None:
    gw = FakeSheetGateway()
    repo = _make_repo(gw)

    # Row 10 already has M (poster) and O (year = 2024), while N (synopsis) and P (source) are empty.
    item = CatalogItem(
        external_id="47400",
        provider="kitsu",
        domain="anime",
        title="Solo Leveling",
        synopsis="Sung Jinwoo awakens as a player.",
        release_year=2025,
        poster_url="https://other.example.com/should_not_overwrite.jpg",
        source_url="https://kitsu.io/anime/solo-leveling",
    )
    gw.update_calls.clear()
    enriched = repo.enrich(10, "Solo Leveling", item, "kitsu")

    assert set(enriched.enriched_fields) == {
        "catalogue_synopsis",
        "catalogue_source_url",
    }
    assert enriched.record.catalogue_poster_url == "https://media.kitsu.app/solo-leveling.jpg"
    assert enriched.record.catalogue_release_year == 2024
    assert enriched.record.catalogue_synopsis == "Sung Jinwoo awakens as a player."
    assert enriched.record.catalogue_source_url == "https://kitsu.io/anime/solo-leveling"
    assert enriched.record.notes == "Jeju Island prelude"
    assert enriched.record.rating == 8.6
    assert gw.update_calls[0] == [
        {"range": "N10", "values": [["Sung Jinwoo awakens as a player."]]},
        {"range": "P10", "values": [["https://kitsu.io/anime/solo-leveling"]]},
    ]


def test_health_diagnostics_reports_formula_health() -> None:
    gw = FakeSheetGateway()
    repo = _make_repo(gw)

    health = repo.diagnose_health()
    assert health.status == "healthy"
    assert health.sheet.connected is True
    assert health.kpis.valid is True
    assert health.formulas.b9_valid is True
    assert health.formulas.b9_regex_rules_count == 2
    assert health.formulas.fg_healthy is True

    # Break B9 -> degraded
    gw.cells[(9, 2)] = "broken"
    degraded = repo.diagnose_health()
    assert degraded.status == "degraded"
    assert degraded.formulas.b9_valid is False
