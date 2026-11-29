"""Unit tests for Google Sheets formula parsing, shifting, and B9 regex resolution."""

from app.domain.formulas import (
    extract_b9_regex_rules,
    resolve_poster_from_rules,
    shift_row_formula,
    validate_b9_formula,
    validate_fg_formulas,
)


def test_extract_b9_regex_rules_and_resolve() -> None:
    b9 = (
        '=MAP(A9:A77, LAMBDA(name, IF(name="", "", IMAGE(IFS('
        'REGEXMATCH(name, "(?i)frieren"), "https://cdn.example.com/frieren.jpg", '
        'REGEXMATCH(name, "(?i)attack on titan|shingeki"), "https://cdn.example.com/aot.jpg", '
        'TRUE, "")))))'
    )
    rules = extract_b9_regex_rules(b9)
    assert len(rules) == 2
    assert rules[0].pattern == "(?i)frieren"
    assert rules[0].url == "https://cdn.example.com/frieren.jpg"
    assert (
        resolve_poster_from_rules("Frieren: Beyond Journey's End", rules)
        == "https://cdn.example.com/frieren.jpg"
    )
    assert (
        resolve_poster_from_rules("Shingeki no Kyojin", rules)
        == "https://cdn.example.com/aot.jpg"
    )
    assert resolve_poster_from_rules("Unknown Anime", rules) is None


def test_shift_row_formula_preserves_literals_and_pinned_rows() -> None:
    f9 = "=IF(E9>0, D9/E9, 0)"
    assert shift_row_formula(f9, 9, 59) == "=IF(E59>0, D59/E59, 0)"

    g9 = '=SPARKLINE(D9, {"charttype","bar";"max",E9;"color1","#09090b"})'
    assert (
        shift_row_formula(g9, 9, 62)
        == '=SPARKLINE(D62, {"charttype","bar";"max",E62;"color1","#09090b"})'
    )

    pinned = "=D9/$E$9+A$9+$B9"
    assert shift_row_formula(pinned, 9, 59) == "=D59/$E$9+A$9+$B59"


def test_validate_b9_and_fg_formulas() -> None:
    assert validate_b9_formula('=MAP(A9:A77, LAMBDA(x, IMAGE("https://x")))') is True
    assert validate_b9_formula("static text") is False

    assert validate_fg_formulas("=D9/E9", '=SPARKLINE(D9, {"charttype","bar"})', 9) == (
        True,
        True,
    )
    assert validate_fg_formulas("", "not a sparkline", 59) == (False, False)
