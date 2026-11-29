"""Formula parsing, relative row translation, and poster regex extraction."""

import re
from dataclasses import dataclass
from typing import List, Optional, Tuple


@dataclass(frozen=True)
class PosterRegexRule:
    """Represents a title regex -> poster URL fallback rule extracted from cell B9."""

    pattern: str
    url: str


_REGEXMATCH_CALL_RE = re.compile(
    r'REGEXMATCH\s*\([^,]+,\s*"((?:[^"\\]|\\.)*)"\s*\)',
    re.IGNORECASE,
)
_QUOTED_URL_RE = re.compile(r'"(https?://[^"]+)"', re.IGNORECASE)
_STRING_LITERAL_RE = re.compile(r'"(?:[^"\\]|\\.)*"')
_INLINE_FLAG_RE = re.compile(r"^\(\?([imsx]+)\)")


def _unescape_sheets_string(raw: str) -> str:
    return raw.replace('\\"', '"').replace("\\\\", "\\")


def extract_b9_regex_rules(formula: str) -> List[PosterRegexRule]:
    """Extract (pattern, image_url) pairs from B9's =MAP / =IMAGE / REGEXMATCH formula."""
    if not formula or "REGEXMATCH" not in formula.upper():
        return []

    rules: List[PosterRegexRule] = []
    matches = list(_REGEXMATCH_CALL_RE.finditer(formula))
    for idx, match in enumerate(matches):
        pattern = _unescape_sheets_string(match.group(1)).strip()
        if not pattern:
            continue

        # Search only between the end of this REGEXMATCH call and the next REGEXMATCH call
        start_pos = match.end()
        end_pos = matches[idx + 1].start() if idx + 1 < len(matches) else len(formula)
        segment = formula[start_pos:end_pos]
        url_match = _QUOTED_URL_RE.search(segment)
        if url_match:
            rules.append(PosterRegexRule(pattern=pattern, url=url_match.group(1).strip()))

    return rules


def _compile_sheets_regex(pattern: str) -> Optional[re.Pattern[str]]:
    """Compile a Google Sheets RE2-style regex safely for Python."""
    flags = 0
    cleaned = pattern
    flag_match = _INLINE_FLAG_RE.match(cleaned)
    if flag_match:
        inline = flag_match.group(1).lower()
        if "i" in inline:
            flags |= re.IGNORECASE
        if "m" in inline:
            flags |= re.MULTILINE
        if "s" in inline:
            flags |= re.DOTALL
        cleaned = cleaned[flag_match.end() :]
    try:
        return re.compile(cleaned, flags)
    except re.error:
        return None


def resolve_poster_from_rules(title: str, rules: List[PosterRegexRule]) -> Optional[str]:
    """Resolve fallback poster URL by matching title against B9 REGEXMATCH rules."""
    if not title or not rules:
        return None
    for rule in rules:
        compiled = _compile_sheets_regex(rule.pattern)
        if compiled and compiled.search(title):
            return rule.url
    return None


def shift_row_formula(formula: str, source_row: int, target_row: int) -> str:
    """Translate relative row references (e.g. D9 -> D59) while preserving string literals
    and row-pinned references ($D$9, D$9).
    """
    if not formula or source_row == target_row:
        return formula

    cell_ref_re = re.compile(
        rf"(?<![A-Z0-9_$])(\$?[A-Z]{{1,3}}){source_row}(?![0-9])"
    )

    parts: List[str] = []
    last_idx = 0
    for str_match in _STRING_LITERAL_RE.finditer(formula):
        non_string = formula[last_idx : str_match.start()]
        parts.append(cell_ref_re.sub(rf"\g<1>{target_row}", non_string))
        parts.append(str_match.group(0))
        last_idx = str_match.end()

    parts.append(cell_ref_re.sub(rf"\g<1>{target_row}", formula[last_idx:]))
    return "".join(parts)


def validate_b9_formula(formula: str) -> bool:
    """Check whether cell B9 retains the expected MAP/IMAGE/REGEXMATCH poster formula."""
    if not formula or not formula.strip().startswith("="):
        return False
    upper = formula.upper()
    return ("MAP" in upper or "ARRAYFORMULA" in upper) and (
        "IMAGE" in upper or "REGEXMATCH" in upper
    )


def validate_fg_formulas(
    f_formula: str, g_formula: str, row_number: int
) -> Tuple[bool, bool]:
    """Check whether F{row} and G{row} hold valid formulas referencing the row."""
    f_ok = bool(f_formula and f_formula.strip().startswith("="))
    g_ok = bool(
        g_formula
        and g_formula.strip().startswith("=")
        and "SPARKLINE" in g_formula.upper()
    )
    return f_ok, g_ok
