"""Google Sheets API gateway powered by gspread and google-auth."""

import base64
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


class GSpreadSheetGateway:
    """Production SheetGateway backed by Google Sheets API v4 via gspread."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._worksheet: Optional[gspread.Worksheet] = None

    def _load_credentials(self) -> Credentials:
        raw_json = self._settings.google_service_account_json.strip()
        if raw_json:
            try:
                info = json.loads(raw_json)
                return Credentials.from_service_account_info(info, scopes=SHEETS_SCOPES)
            except Exception as exc:
                raise ConfigurationError(
                    "Invalid GOOGLE_SERVICE_ACCOUNT_JSON payload."
                ) from exc

        b64_creds = self._settings.google_service_account_base64.strip()
        if b64_creds:
            try:
                decoded = base64.b64decode(b64_creds).decode("utf-8")
                info = json.loads(decoded)
                return Credentials.from_service_account_info(info, scopes=SHEETS_SCOPES)
            except Exception as exc:
                raise ConfigurationError(
                    "Invalid GOOGLE_SERVICE_ACCOUNT_BASE64 payload."
                ) from exc

        cred_path = self._settings.google_application_credentials.strip()
        if cred_path:
            if cred_path.startswith("{"):
                try:
                    info = json.loads(cred_path)
                    return Credentials.from_service_account_info(
                        info, scopes=SHEETS_SCOPES
                    )
                except Exception as exc:
                    raise ConfigurationError(
                        "Invalid inline JSON in GOOGLE_APPLICATION_CREDENTIALS."
                    ) from exc

            resolved = Path(cred_path)
            if not resolved.is_file() and not resolved.is_absolute():
                backend_root = Path(__file__).resolve().parents[2]
                candidate = backend_root / cred_path
                if candidate.is_file():
                    resolved = candidate
            if not resolved.is_file():
                raise ConfigurationError(
                    f"Service account JSON not found at GOOGLE_APPLICATION_CREDENTIALS: {cred_path}"
                )
            try:
                return Credentials.from_service_account_file(
                    str(resolved), scopes=SHEETS_SCOPES
                )
            except Exception as exc:
                raise ConfigurationError(
                    "Failed to parse service account JSON file."
                ) from exc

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
