"""Google Sheets API gateway powered by gspread and google-auth."""

import ast
import base64
import binascii
import json
import re
from pathlib import Path
from typing import Any, Dict, List, Optional

import gspread
from google.oauth2.service_account import Credentials

from app.core.config import Settings
from app.core.exceptions import ConfigurationError

SHEETS_SCOPES = [
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/drive.readonly",
]

_ENV_PREFIX_RE = re.compile(
    r"^(?:export\s+)?GOOGLE_(?:SERVICE_ACCOUNT_JSON|SERVICE_ACCOUNT_BASE64|APPLICATION_CREDENTIALS)\s*=\s*",
    re.IGNORECASE,
)
_TRAILING_COMMA_RE = re.compile(r",\s*([}\]])")
_RENDER_SECRET_FILE = Path("/etc/secrets/credentials.json")


def _clean_invisible_and_prefix(raw: str) -> str:
    cleaned = (
        raw.replace("\ufeff", "")
        .replace("\u200b", "")
        .replace("\u200c", "")
        .replace("\u200d", "")
        .strip()
    )
    if _ENV_PREFIX_RE.match(cleaned):
        cleaned = _ENV_PREFIX_RE.sub("", cleaned, count=1).strip()
    return cleaned


def _strip_matching_quotes(text: str) -> str:
    cleaned = text.strip()
    quote_pairs = {("'"): "'", ('"'): '"', ("“"): "”", ("‘"): "’"}
    while len(cleaned) >= 2:
        expected_end = quote_pairs.get(cleaned[0])
        if expected_end and cleaned[-1] == expected_end:
            inner = cleaned[1:-1].strip()
            if not inner:
                break
            cleaned = inner
        else:
            break
    return cleaned


def _normalize_service_account_dict(info: Dict[str, Any]) -> Dict[str, Any]:
    normalized = dict(info)
    private_key = normalized.get("private_key")
    if isinstance(private_key, str):
        normalized["private_key"] = (
            private_key.replace("\\r\\n", "\n")
            .replace("\\n", "\n")
            .replace("\r\n", "\n")
        )
    return normalized


def _build_safe_diagnostic(raw: str, source_name: str, reason: str) -> str:
    cleaned = _clean_invisible_and_prefix(raw)
    unquoted = _strip_matching_quotes(cleaned)
    first_char = unquoted[:1] or "<empty>"
    last_char = unquoted[-1:] or "<empty>"
    return (
        f"Invalid {source_name} payload ({reason}; len={len(cleaned)}, "
        f"starts_with={first_char!r}, ends_with={last_char!r}). "
        "Provide raw service-account JSON, base64-encoded JSON, or a valid secret file path."
    )


def _try_parse_json_dict(raw: str, *, _depth: int = 0) -> Optional[Dict[str, Any]]:
    if _depth > 3 or not raw:
        return None

    base = _clean_invisible_and_prefix(raw)
    unquoted = _strip_matching_quotes(base)
    normalized_quotes = (
        unquoted.replace("“", '"').replace("”", '"').replace("‘", "'").replace("’", "'")
    )

    raw_variants = [base, unquoted, normalized_quotes]
    expanded: List[str] = []
    for variant in raw_variants:
        if not variant:
            continue
        expanded.append(variant)
        if "&quot;" in variant:
            expanded.append(variant.replace("&quot;", '"'))
        if '\\"' in variant:
            expanded.append(variant.replace('\\"', '"'))
        if "\\n" in variant and variant.lstrip().startswith("{"):
            unescaped = (
                variant.replace('\\"', '"')
                .replace("\\n", "\n")
                .replace("\\r", "")
                .replace("\\t", " ")
            )
            expanded.append(unescaped)

    # Deduplicate while preserving order
    seen: set[str] = set()
    candidates: List[str] = []
    for item in expanded:
        for form in (item, _TRAILING_COMMA_RE.sub(r"\1", item)):
            if form not in seen:
                seen.add(form)
                candidates.append(form)

    for candidate in candidates:
        try:
            parsed = json.loads(candidate, strict=False)
        except Exception:
            parsed = None

        if isinstance(parsed, dict):
            return _normalize_service_account_dict(parsed)
        if isinstance(parsed, str):
            nested = _try_parse_json_dict(parsed.strip(), _depth=_depth + 1)
            if nested is not None:
                return nested

        # Support Python single-quoted dict strings pasted from logs/REPL
        stripped = candidate.strip()
        if stripped.startswith("{") and stripped.endswith("}"):
            try:
                lit = ast.literal_eval(stripped)
            except Exception:
                lit = None
            if isinstance(lit, dict):
                return _normalize_service_account_dict(lit)

    return None


def _try_decode_base64_json(raw: str) -> Optional[Dict[str, Any]]:
    cleaned = _strip_matching_quotes(_clean_invisible_and_prefix(raw))
    compact = "".join(cleaned.split())
    if not compact or compact.startswith("{"):
        return None
    padded = compact + "=" * ((4 - len(compact) % 4) % 4)
    for decoder in (base64.b64decode, base64.urlsafe_b64decode):
        try:
            decoded_bytes = decoder(padded)
            decoded_text = decoded_bytes.decode("utf-8")
        except (binascii.Error, ValueError, UnicodeDecodeError):
            continue
        parsed = _try_parse_json_dict(decoded_text.strip())
        if parsed is not None:
            return parsed
    return None


def _resolve_existing_file(path_candidate: str) -> Optional[Path]:
    cleaned = _strip_matching_quotes(_clean_invisible_and_prefix(path_candidate))
    if not cleaned or cleaned.startswith("{") or len(cleaned) > 512:
        return None
    resolved = Path(cleaned)
    if resolved.is_file():
        return resolved
    if not resolved.is_absolute():
        backend_root = Path(__file__).resolve().parents[2]
        candidate = backend_root / cleaned
        if candidate.is_file():
            return candidate
    return None


def parse_service_account_info(raw_payload: str, source_name: str) -> Dict[str, Any]:
    """Parse service account JSON from raw, multi-line, quoted, or base64-encoded strings."""
    cleaned = _clean_invisible_and_prefix(raw_payload)
    if not cleaned:
        raise ConfigurationError(f"Empty {source_name} payload.")

    parsed = _try_parse_json_dict(cleaned)
    if parsed is None:
        parsed = _try_decode_base64_json(cleaned)
    if parsed is None:
        # Also allow a file path (e.g. /etc/secrets/credentials.json) in GOOGLE_SERVICE_ACCOUNT_JSON
        file_path = _resolve_existing_file(cleaned)
        if file_path is not None:
            file_text = file_path.read_text(encoding="utf-8")
            parsed = _try_parse_json_dict(file_text) or _try_decode_base64_json(file_text)
    if parsed is None:
        reason = "could not parse JSON or base64 JSON"
        try:
            json.loads(_strip_matching_quotes(cleaned), strict=False)
        except json.JSONDecodeError as exc:
            reason = f"JSONDecodeError: {exc.msg} at line {exc.lineno} col {exc.colno}"
        raise ConfigurationError(_build_safe_diagnostic(cleaned, source_name, reason))
    return parsed


class GSpreadSheetGateway:
    """Production SheetGateway backed by Google Sheets API v4 via gspread."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._worksheet: Optional[gspread.Worksheet] = None
        self.last_credential_source: Optional[str] = None

    def _credentials_from_info(self, info: Dict[str, Any], source_name: str) -> Credentials:
        missing = [
            key
            for key in ("client_email", "private_key", "token_uri")
            if not str(info.get(key) or "").strip()
        ]
        if missing:
            raise ConfigurationError(
                f"Service account payload in {source_name} is missing required fields: {', '.join(missing)}."
            )
        try:
            return Credentials.from_service_account_info(info, scopes=SHEETS_SCOPES)
        except Exception as exc:
            raise ConfigurationError(
                f"Invalid service account fields in {source_name}: {exc}"
            ) from exc

    def _load_credentials(self) -> Credentials:
        raw_json = self._settings.google_service_account_json.strip()
        if raw_json:
            self.last_credential_source = "GOOGLE_SERVICE_ACCOUNT_JSON"
            info = parse_service_account_info(raw_json, "GOOGLE_SERVICE_ACCOUNT_JSON")
            return self._credentials_from_info(info, "GOOGLE_SERVICE_ACCOUNT_JSON")

        b64_creds = self._settings.google_service_account_base64.strip()
        if b64_creds:
            self.last_credential_source = "GOOGLE_SERVICE_ACCOUNT_BASE64"
            info = parse_service_account_info(
                b64_creds, "GOOGLE_SERVICE_ACCOUNT_BASE64"
            )
            return self._credentials_from_info(info, "GOOGLE_SERVICE_ACCOUNT_BASE64")

        cred_val = self._settings.google_application_credentials.strip()
        if cred_val:
            self.last_credential_source = "GOOGLE_APPLICATION_CREDENTIALS"
            unquoted = _strip_matching_quotes(_clean_invisible_and_prefix(cred_val))
            inline_info = _try_parse_json_dict(cred_val) or _try_decode_base64_json(cred_val)
            if inline_info is not None:
                return self._credentials_from_info(
                    inline_info, "GOOGLE_APPLICATION_CREDENTIALS"
                )
            if unquoted.startswith("{"):
                raise ConfigurationError(
                    _build_safe_diagnostic(
                        cred_val,
                        "GOOGLE_APPLICATION_CREDENTIALS",
                        "inline JSON syntax error",
                    )
                )

            resolved = _resolve_existing_file(unquoted)
            if resolved is None:
                raise ConfigurationError(
                    f"Service account JSON not found at GOOGLE_APPLICATION_CREDENTIALS: {unquoted}"
                )
            try:
                file_text = resolved.read_text(encoding="utf-8")
            except Exception as exc:
                raise ConfigurationError(
                    f"Failed to read service account JSON file at {resolved}: {exc}"
                ) from exc
            info = parse_service_account_info(
                file_text, f"GOOGLE_APPLICATION_CREDENTIALS ({resolved.name})"
            )
            return self._credentials_from_info(info, "GOOGLE_APPLICATION_CREDENTIALS")

        if _RENDER_SECRET_FILE.is_file():
            self.last_credential_source = str(_RENDER_SECRET_FILE)
            file_text = _RENDER_SECRET_FILE.read_text(encoding="utf-8")
            info = parse_service_account_info(file_text, str(_RENDER_SECRET_FILE))
            return self._credentials_from_info(info, str(_RENDER_SECRET_FILE))

        self.last_credential_source = None
        raise ConfigurationError(
            "Google credentials not configured. Set GOOGLE_APPLICATION_CREDENTIALS, "
            "GOOGLE_SERVICE_ACCOUNT_JSON, or GOOGLE_SERVICE_ACCOUNT_BASE64."
        )

    def _get_worksheet(self) -> gspread.Worksheet:
        if self._worksheet is not None:
            return self._worksheet

        if not self._settings.google_spreadsheet_id.strip():
            raise ConfigurationError("GOOGLE_SPREADSHEET_ID is not configured.")

        creds = self._load_credentials()
        client = gspread.authorize(creds)
        spreadsheet = client.open_by_key(self._settings.google_spreadsheet_id.strip())
        self._worksheet = spreadsheet.worksheet(self._settings.anime_sheet_tab)
        return self._worksheet

    def reset_connection(self) -> None:
        self._worksheet = None

    def batch_get(
        self, ranges: List[str], value_render_option: str = "FORMATTED_VALUE"
    ) -> List[List[List[Any]]]:
        ws = self._get_worksheet()
        raw_results = ws.batch_get(ranges, value_render_option=value_render_option)
        return [list(item) for item in raw_results]

    def batch_update(
        self, data: List[Dict[str, Any]], value_input_option: str = "USER_ENTERED"
    ) -> None:
        ws = self._get_worksheet()
        ws.batch_update(data, value_input_option=value_input_option)

    def batch_clear(self, ranges: List[str]) -> None:
        ws = self._get_worksheet()
        ws.batch_clear(ranges)
