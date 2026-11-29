"""Tests for environment aliases, Render JSON/Base64 credentials, and CORS regex."""

import base64
import json
from unittest.mock import patch

from app.core.config import Settings
from app.repositories.sheets_gateway import GSpreadSheetGateway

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
