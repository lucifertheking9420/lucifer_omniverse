"""Tests for environment aliases, Render JSON/Base64 credentials, and CORS regex."""

import base64
import json
from pathlib import Path
from unittest.mock import patch

import pytest

from app.core.config import Settings
from app.core.exceptions import ConfigurationError
from app.repositories.sheets_gateway import GSpreadSheetGateway, parse_service_account_info

_SAMPLE_SA = {
    "type": "service_account",
    "project_id": "test-project",
    "private_key_id": "key123",
    "private_key": "-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----\n",
    "client_email": "bot@test-project.iam.gserviceaccount.com",
    "client_id": "123456789",
    "token_uri": "https://oauth2.googleapis.com/token",
}


def test_google_sheet_id_alias_works() -> None:
    s = Settings(GOOGLE_SHEET_ID="alias_sheet_123")
    assert s.google_spreadsheet_id == "alias_sheet_123"


def test_credentials_load_from_raw_json_and_base64() -> None:
    raw = json.dumps(_SAMPLE_SA)
    b64 = base64.b64encode(raw.encode("utf-8")).decode("utf-8")

    with patch(
        "app.repositories.sheets_gateway.Credentials.from_service_account_info",
        return_value="mock-creds",
    ) as mock_info:
        gw_json = GSpreadSheetGateway(Settings(google_service_account_json=raw))
        assert gw_json._load_credentials() == "mock-creds"

        gw_inline = GSpreadSheetGateway(Settings(google_application_credentials=raw))
        assert gw_inline._load_credentials() == "mock-creds"

        gw_b64 = GSpreadSheetGateway(Settings(google_service_account_base64=b64))
        assert gw_b64._load_credentials() == "mock-creds"

        assert mock_info.call_count == 3


def test_credentials_edge_cases_multiline_escaped_quotes_and_base64(
    tmp_path: Path,
) -> None:
    raw = json.dumps(_SAMPLE_SA)
    # 1. Multi-line pasted JSON with literal raw newlines inside private_key
    multiline_raw = raw.replace("\\n", "\n")
    # 2. Double-escaped \\n inside private_key
    double_escaped = json.dumps(
        {
            **_SAMPLE_SA,
            "private_key": "-----BEGIN PRIVATE KEY-----\\nTEST\\n-----END PRIVATE KEY-----\\n",
        }
    )
    # 3. Accidental surrounding single & double quotes + JSON string encoded
    single_quoted = f"'{raw}'"
    double_quoted_raw = f'"{raw}"'
    json_string_encoded = json.dumps(raw)
    # 4. Base64 (without padding and with newlines) inside GOOGLE_SERVICE_ACCOUNT_JSON
    b64_unpadded = base64.urlsafe_b64encode(raw.encode("utf-8")).decode("utf-8").rstrip("=")
    b64_with_breaks = f"{b64_unpadded[:20]}\n{b64_unpadded[20:]}"

    with patch(
        "app.repositories.sheets_gateway.Credentials.from_service_account_info",
        side_effect=lambda info, scopes: info,
    ):
        for payload in (
            multiline_raw,
            double_escaped,
            single_quoted,
            double_quoted_raw,
            json_string_encoded,
            b64_with_breaks,
        ):
            gw = GSpreadSheetGateway(Settings(google_service_account_json=payload))
            loaded = gw._load_credentials()
            assert loaded["client_email"] == _SAMPLE_SA["client_email"]
            assert loaded["private_key"] == _SAMPLE_SA["private_key"]

        # Base64 directly inside GOOGLE_APPLICATION_CREDENTIALS
        gw_app_b64 = GSpreadSheetGateway(
            Settings(google_application_credentials=b64_unpadded)
        )
        assert gw_app_b64._load_credentials()["client_email"] == _SAMPLE_SA["client_email"]

        # File path with accidental quotes and double-escaped private_key
        cred_file = tmp_path / "sa.json"
        cred_file.write_text(double_escaped, encoding="utf-8")
        gw_file = GSpreadSheetGateway(
            Settings(google_application_credentials=f'"{cred_file}"')
        )
        loaded_file = gw_file._load_credentials()
        assert loaded_file["private_key"] == _SAMPLE_SA["private_key"]


def test_invalid_service_account_payload_raises_configuration_error() -> None:
    with pytest.raises(ConfigurationError):
        parse_service_account_info("not-valid-json-or-base64!!!", "TEST_ENV")


def test_settings_strips_quotes_and_whitespace_from_sheet_id() -> None:
    s = Settings(
        GOOGLE_SPREADSHEET_ID='  "1TB4LZfmLRSVJ_1MpeJZbEUA4av7N2O8Bdx2ZaoVJ1y4"  ',
        ANIME_SHEET_TAB="  'Anime Watchlist' ",
    )
    assert s.google_spreadsheet_id == "1TB4LZfmLRSVJ_1MpeJZbEUA4av7N2O8Bdx2ZaoVJ1y4"
    assert s.anime_sheet_tab == "Anime Watchlist"


def test_credentials_additional_render_paste_quirks(tmp_path: Path) -> None:
    raw = json.dumps(_SAMPLE_SA)
    # Escaped quotes on multiline JSON (not starting with '{"')
    multiline_escaped_quotes = json.dumps(_SAMPLE_SA, indent=2).replace('"', '\\"')
    # Literal \n outside JSON strings
    literal_backslash_n_json = raw.replace(', "', ',\\n  "')
    # Env prefix accidentally pasted into value box
    env_prefixed = f"GOOGLE_SERVICE_ACCOUNT_JSON={raw}"
    # Single-quoted Python dict literal + trailing comma
    python_dict_str = repr(_SAMPLE_SA).replace("}", ", }")
    # File path placed inside GOOGLE_SERVICE_ACCOUNT_JSON
    cred_file = tmp_path / "render_sa.json"
    cred_file.write_text(raw, encoding="utf-8")

    with patch(
        "app.repositories.sheets_gateway.Credentials.from_service_account_info",
        side_effect=lambda info, scopes: info,
    ):
        for payload in (
            multiline_escaped_quotes,
            literal_backslash_n_json,
            env_prefixed,
            python_dict_str,
            str(cred_file),
        ):
            gw = GSpreadSheetGateway(Settings(google_service_account_json=payload))
            loaded = gw._load_credentials()
            assert loaded["client_email"] == _SAMPLE_SA["client_email"]
            assert gw.last_credential_source == "GOOGLE_SERVICE_ACCOUNT_JSON"

    # Missing required fields produces clear ConfigurationError without leaking key
    incomplete = json.dumps({"type": "service_account", "project_id": "x"})
    gw_incomplete = GSpreadSheetGateway(Settings(google_service_account_json=incomplete))
    with pytest.raises(ConfigurationError) as exc_info:
        gw_incomplete._load_credentials()
    assert "missing required fields" in str(exc_info.value)
