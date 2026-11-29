"""Spreadsheet layout constants and immutable safety boundaries."""

from enum import Enum
from typing import Dict, FrozenSet, Tuple


class AnimeStatus(str, Enum):
    COMPLETED = "Completed"
    ONGOING = "Ongoing"
    PLAN_TO_WATCH = "Plan to Watch"
    ON_HOLD = "On Hold"
    DROPPED = "Dropped"


# Spreadsheet coordinates (1-indexed rows & columns)
HEADER_ROW: int = 8
FIRST_RECORD_ROW: int = 9
LAST_RECORD_ROW: int = 77
PRIMARY_START_ROW: int = 9
PRIMARY_END_ROW: int = 58
RESERVED_START_ROW: int = 59
RESERVED_END_ROW: int = 77
TOTAL_CAPACITY: int = LAST_RECORD_ROW - FIRST_RECORD_ROW + 1  # 69

# Read-only KPI cells
KPI_CELLS: Dict[str, str] = {
    "total_seasons": "A5",
    "completed_anime": "B5",
    "episodes_watched": "D5",
    "hours_watched": "F5",
    "active_series": "H5",
    "average_rating": "J5",
}

# Column indices (1-indexed)
COL_NAME = 1           # A - Writable
COL_COVER = 2          # B - STRICTLY PROTECTED (=MAP / =IMAGE array formula in B9)
COL_STATUS = 3         # C - Writable
COL_EP_WATCHING = 4    # D - Writable
COL_EP_TOTAL = 5       # E - Writable
COL_PROGRESS_PCT = 6   # F - PROTECTED (=D9/E9 formula)
COL_PROGRESS_BAR = 7   # G - PROTECTED (=SPARKLINE formula)
COL_GENRE = 8          # H - Writable
COL_PLATFORM = 9       # I - Writable
COL_RATING = 10        # J - Writable
COL_NOTES = 11         # K - Writable
COL_FRANCHISE = 12     # L - Writable
COL_CAT_POSTER = 13    # M - Writable
COL_CAT_SYNOPSIS = 14  # N - Writable
COL_CAT_YEAR = 15      # O - Writable
COL_CAT_SOURCE = 16    # P - Writable

MAX_COL_INDEX = 16

COL_INDEX_TO_LETTER: Dict[int, str] = {
    1: "A",
    2: "B",
    3: "C",
    4: "D",
    5: "E",
    6: "F",
    7: "G",
    8: "H",
    9: "I",
    10: "J",
    11: "K",
    12: "L",
    13: "M",
    14: "N",
    15: "O",
    16: "P",
}

PROTECTED_COLUMNS: FrozenSet[int] = frozenset({COL_COVER, COL_PROGRESS_PCT, COL_PROGRESS_BAR})
PROTECTED_COLUMN_LETTERS: FrozenSet[str] = frozenset({"B", "F", "G"})

WRITABLE_COLUMNS: Tuple[int, ...] = (
    COL_NAME,
    COL_STATUS,
    COL_EP_WATCHING,
    COL_EP_TOTAL,
    COL_GENRE,
    COL_PLATFORM,
    COL_RATING,
    COL_NOTES,
    COL_FRANCHISE,
    COL_CAT_POSTER,
    COL_CAT_SYNOPSIS,
    COL_CAT_YEAR,
    COL_CAT_SOURCE,
)

WRITABLE_COLUMN_LETTERS: FrozenSet[str] = frozenset(
    COL_INDEX_TO_LETTER[idx] for idx in WRITABLE_COLUMNS
)

# Field name -> Column letter mapping for cell-level PATCH updates
FIELD_TO_COL_LETTER: Dict[str, str] = {
    "name": "A",
    "status": "C",
    "episode_watching_now": "D",
    "episodes_in_season": "E",
    "genre": "H",
    "platform": "I",
    "rating": "J",
    "notes": "K",
    "franchise": "L",
    "catalogue_poster_url": "M",
    "catalogue_synopsis": "N",
    "catalogue_release_year": "O",
    "catalogue_source_url": "P",
}
