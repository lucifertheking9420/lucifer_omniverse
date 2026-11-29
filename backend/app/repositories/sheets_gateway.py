"""Google Sheets API gateway powered by gspread and google-auth."""

import base64
import binascii
import json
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


def _strip_matching_quotes(text: str) -> str:
    cleaned = text.strip()
    while len(cleaned) >= 2 and cleaned[0] == cleaned[-1] and cleaned[0] in ("'", '"'):
        inner = cleaned[1:-1].strip()
        if not inner:
            break
        cleaned = inner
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


def _try_parse_json_dict(raw: str, *, _depth: int = 0) -> Optional[Dict[str, Any]]:
    if _depth > 3 or not raw:
        return None
    candidates = [raw]
    unquoted = _strip_matching_quotes(raw)
    if unquoted != raw:
        candidates.append(unquoted)
    if '\\"' in unquoted and not unquoted.startswith('{"'):
        pass
    elif '\\"' in unquoted:
        candidates.append(unquoted.replace('\\"', '"'))

    for candidate in candidates:
        try:
            parsed = json.loads(candidate, strict=False)
        except Exception:
            continue
        if isinstance(parsed, dict):
            return _normalize_service_account_dict(parsed)
        if isinstance(parsed, str):
            nested = _try_parse_json_dict(parsed.strip(), _depth=_depth + 1)
            if nested is not None:
                return nested
    return None


def _try_decode_base64_json(raw: str) -> Optional[Dict[str, Any]]:
    compact = "".join(_strip_matching_quotes(raw).split())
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


def parse_service_account_info(raw_payload: str, source_name: str) -> Dict[str, Any]:
    """Parse service account JSON from raw, multi-line, quoted, or base64-encoded strings."""
    cleaned = raw_payload.strip()
    if not cleaned:
        raise ConfigurationError(f"Empty {source_name} payload.")

    parsed = _try_parse_json_dict(cleaned)
    if parsed is None:
        parsed = _try_decode_base64_json(cleaned)
    if parsed is None:
        raise ConfigurationError(
            f"Invalid {source_name} payload. Provide valid service-account JSON "
            "or base64-encoded JSON."
        )
    return parsed


class GSpreadSheetGateway:
    """Production SheetGateway backed by Google Sheets API v4 via gspread."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._worksheet: Optional[gspread.Worksheet] = None

    def _credentials_from_info(self, info: Dict[str, Any], source_name: str) -> Credentials:
        try:
            return Credentials.from_service_account_info(info, scopes=SHEETS_SCOPES)
        except Exception as exc:
            raise ConfigurationError(
                f"Invalid service account fields in {source_name}: {exc}"
            ) from exc

    def _load_credentials(self) -> Credentials:
        raw_json = self._settings.google_service_account_json.strip()
        if raw_json:
            info = parse_service_account_info(raw_json, "GOOGLE_SERVICE_ACCOUNT_JSON")
            return self._credentials_from_info(info, "GOOGLE_SERVICE_ACCOUNT_JSON")

        b64_creds = self._settings.google_service_account_base64.strip()
        if b64_creds:
            info = parse_service_account_info(
                b64_creds, "GOOGLE_SERVICE_ACCOUNT_BASE64"
            )
            return self._credentials_from_info(info, "GOOGLE_SERVICE_ACCOUNT_BASE64")

        cred_val = self._settings.google_application_credentials.strip()
        if cred_val:
            unquoted = _strip_matching_quotes(cred_val)
            # Support inline JSON or base64-encoded JSON directly in GOOGLE_APPLICATION_CREDENTIALS
            inline_info = _try_parse_json_dict(cred_val) or _try_decode_base64_json(cred_val)
            if inline_info is not None:
                return self._credentials_from_info(
                    inline_info, "GOOGLE_APPLICATION_CREDENTIALS"
                )
            if unquoted.startswith("{"):
                raise ConfigurationError(
                    "Invalid inline JSON in GOOGLE_APPLICATION_CREDENTIALS."
                )

            resolved = Path(unquoted)
            if not resolved.is_file() and not resolved.is_absolute():
                backend_root = Path(__file__).resolve().parents[2]
                candidate = backend_root / unquoted
                if candidate.is_file():
                    resolved = candidate
            if not resolved.is_file():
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
