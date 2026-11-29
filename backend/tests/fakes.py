"""In-memory fake SheetGateway & Kitsu transport for deterministic tests."""

import re
from typing import Any, Dict, List, Tuple

from app.domain.constants import FIRST_RECORD_ROW, LAST_RECORD_ROW, PRIMARY_END_ROW

_CELL_RE = re.compile(r"^([A-Z]+)([0-9]+)$", re.IGNORECASE)
_RANGE_RE = re.compile(r"^([A-Z]+)([0-9]+):([A-Z]+)([0-9]+)$", re.IGNORECASE)


def _col_idx(letter: str) -> int:
    num = 0
    for ch in letter.upper():
        num = num * 26 + (ord(ch) - ord("A") + 1)
    return num


def _parse_a1(a1: str) -> Tuple[int, int, int, int]:
    cleaned = a1.strip()
    m = _RANGE_RE.match(cleaned)
    if m:
        return (
            int(m.group(2)),
            _col_idx(m.group(1)),
            int(m.group(4)),
            _col_idx(m.group(3)),
        )
    m2 = _CELL_RE.match(cleaned)
    if m2:
        r = int(m2.group(2))
        c = _col_idx(m2.group(1))
        return (r, c, r, c)
    raise ValueError(f"Unsupported A1 range: {a1}")


class FakeSheetGateway:
    """Simulates Google Sheets 'Anime Watchlist' tab with formulas & audit log."""

    def __init__(self, *, populate_full_primary: bool = False) -> None:
        self.cells: Dict[Tuple[int, int], Any] = {}
        self.update_calls: List[List[Dict[str, Any]]] = []
        self.clear_calls: List[List[str]] = []

        # KPI cells (Row 5)
        self.cells[(5, 1)] = "12"
        self.cells[(5, 2)] = "7"
        self.cells[(5, 4)] = "184"
        self.cells[(5, 6)] = "73.6"
        self.cells[(5, 8)] = "3"
        self.cells[(5, 10)] = "8.75"

        # B9 protected MAP/IMAGE/REGEXMATCH array formula
        self.cells[(9, 2)] = (
            '=MAP(A9:A77, LAMBDA(title, IF(title="", "", IMAGE(IFS('
            'REGEXMATCH(title, "(?i)frieren"), "https://cdn.example.com/frieren.jpg", '
            'REGEXMATCH(title, "(?i)solo leveling"), "https://cdn.example.com/solo.jpg", '
            'TRUE, "")))))'
        )

        # Row 9-58 have F/G formulas; reserved rows 59-77 start blank F/G to test copy
        for r in range(FIRST_RECORD_ROW, PRIMARY_END_ROW + 1):
            self.cells[(r, 6)] = f"=IF(E{r}>0, D{r}/E{r}, 0)"
            self.cells[(r, 7)] = (
                f'=IF(E{r}>0, SPARKLINE(D{r}, {{"charttype","bar";"max",E{r}}}), "")'
            )

        # Seed two realistic rows
        self._seed_row(
            9,
            name="Frieren: Beyond Journey's End",
            status="Completed",
            ep_now=28,
            ep_total=28,
            genre="Fantasy, Adventure",
            platform="Crunchyroll",
            rating=9.5,
            notes="Finished Season 1",
            franchise="Frieren",
        )
        self._seed_row(
            10,
            name="Solo Leveling",
            status="Ongoing",
            ep_now=7,
            ep_total=12,
            genre="Action, Fantasy",
            platform="Crunchyroll",
            rating=8.6,
            notes="Jeju Island prelude",
            franchise="Solo Leveling",
            cat_poster="https://media.kitsu.app/solo-leveling.jpg",
            cat_year=2024,
        )

        if populate_full_primary:
            for r in range(11, PRIMARY_END_ROW + 1):
                self._seed_row(
                    r,
                    name=f"Primary Filler {r}",
                    status="Completed",
                    ep_now=12,
                    ep_total=12,
                )

    def _seed_row(
        self,
        row: int,
        *,
        name: str,
        status: str,
        ep_now: int,
        ep_total: int,
        genre: str = "",
        platform: str = "",
        rating: Any = "",
        notes: str = "",
        franchise: str = "",
        cat_poster: str = "",
        cat_synopsis: str = "",
        cat_year: Any = "",
        cat_source: str = "",
    ) -> None:
        self.cells[(row, 1)] = name
        self.cells[(row, 3)] = status
        self.cells[(row, 4)] = ep_now
        self.cells[(row, 5)] = ep_total
        self.cells[(row, 8)] = genre
        self.cells[(row, 9)] = platform
        self.cells[(row, 10)] = rating
        self.cells[(row, 11)] = notes
        self.cells[(row, 12)] = franchise
        self.cells[(row, 13)] = cat_poster
        self.cells[(row, 14)] = cat_synopsis
        self.cells[(row, 15)] = cat_year
        self.cells[(row, 16)] = cat_source

    def _render_value(self, row: int, col: int, render_option: str) -> Any:
        raw = self.cells.get((row, col), "")
        if render_option == "FORMULA":
            return raw
        if col == 6 and isinstance(raw, str) and raw.startswith("="):
            ep_now = self.cells.get((row, 4), 0) or 0
            ep_total = self.cells.get((row, 5), 0) or 0
            if isinstance(ep_total, (int, float)) and ep_total > 0:
                pct = (float(ep_now) / float(ep_total)) * 100.0
                return f"{pct:.1f}%"
            return "0.0%"
        if col == 7 and isinstance(raw, str) and raw.startswith("="):
            return ""
        return "" if raw is None else str(raw)

    def batch_get(
        self, ranges: List[str], value_render_option: str = "FORMATTED_VALUE"
    ) -> List[List[List[Any]]]:
        results: List[List[List[Any]]] = []
        for a1 in ranges:
            r1, c1, r2, c2 = _parse_a1(a1)
            matrix: List[List[Any]] = []
            for r in range(r1, r2 + 1):
                row_vals = [
                    self._render_value(r, c, value_render_option)
                    for c in range(c1, c2 + 1)
                ]
                matrix.append(row_vals)
            results.append(matrix)
        return results

    def batch_update(
        self, data: List[Dict[str, Any]], value_input_option: str = "USER_ENTERED"
    ) -> None:
        self.update_calls.append(data)
        for item in data:
            r1, c1, r2, c2 = _parse_a1(item["range"])
            values = item["values"]
            for dr in range(r2 - r1 + 1):
                for dc in range(c2 - c1 + 1):
                    self.cells[(r1 + dr, c1 + dc)] = values[dr][dc]

    def batch_clear(self, ranges: List[str]) -> None:
        self.clear_calls.append(ranges)
        for a1 in ranges:
            r1, c1, r2, c2 = _parse_a1(a1)
            for r in range(r1, r2 + 1):
                for c in range(c1, c2 + 1):
                    self.cells.pop((r, c), None)

    def fill_all_reserved_rows(self) -> None:
        for r in range(59, LAST_RECORD_ROW + 1):
            self._seed_row(
                r,
                name=f"Reserved Filler {r}",
                status="Plan to Watch",
                ep_now=0,
                ep_total=0,
            )
