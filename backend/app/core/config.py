"""Application configuration loaded exclusively from environment variables."""

from functools import lru_cache
from typing import List

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime settings for lucifer_omniverse."""

    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # Application
    app_name: str = "lucifer_omniverse"
    app_env: str = "development"
    app_version: str = "1.0.0"
    api_v1_prefix: str = "/api/v1"
    log_level: str = "INFO"

    # CORS
    cors_origins: str = (
        "http://localhost:5173,http://127.0.0.1:5173,capacitor://localhost,http://localhost"
    )
    cors_origin_regex: str = ""

    # Optional Auth Middleware (personal use = false; public publish = true)
    auth_enabled: bool = False
    api_key: str = ""
    jwt_secret: str = ""
    jwt_algorithm: str = "HS256"

    # Google Sheets ("Brain")
    google_spreadsheet_id: str = Field(
        default="1TB4LZfmLRSVJ_1MpeJZbEUA4av7N2O8Bdx2ZaoVJ1y4",
        validation_alias=AliasChoices("GOOGLE_SPREADSHEET_ID", "GOOGLE_SHEET_ID"),
    )
    anime_sheet_tab: str = "Anime Watchlist"
    google_application_credentials: str = ""
    google_service_account_base64: str = ""
    google_service_account_json: str = ""

    # Caching
    bootstrap_cache_ttl_seconds: int = Field(default=15, ge=0, le=300)

    # External Catalog Providers
    kitsu_api_base_url: str = "https://kitsu.io/api/edge"
    catalog_http_timeout_seconds: float = Field(default=10.0, gt=0.5, le=60.0)
    tmdb_api_key: str = ""
    mal_client_id: str = ""

    @property
    def cors_origin_list(self) -> List[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
