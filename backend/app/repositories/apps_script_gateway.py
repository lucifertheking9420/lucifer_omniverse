"""HTTP gateway for communicating with a deployed Google Apps Script Web App (/exec)."""

from typing import Any, Dict, Optional

import httpx

from app.core.exceptions import (
    CatalogProviderError,
    ConfigurationError,
    DuplicateEntryError,
    OmniverseError,
    OptimisticLockError,
    ProtectedCellError,
    RowNotFoundError,
    SheetCapacityError,
    ValidationRuleError,
)

_ERROR_MAP: Dict[str, type[OmniverseError]] = {
    "configuration_error": ConfigurationError,
    "row_not_found": RowNotFoundError,
    "optimistic_lock_conflict": OptimisticLockError,
    "duplicate_entry": DuplicateEntryError,
    "sheet_capacity_full": SheetCapacityError,
    "validation_rule_error": ValidationRuleError,
    "protected_cell_violation": ProtectedCellError,
    "catalog_provider_error": CatalogProviderError,
}


class AppsScriptGateway:
    """Client for Google Apps Script /exec JSON endpoints (handles 302 redirects cleanly)."""

    def __init__(
        self,
        web_app_url: str,
        timeout_seconds: float = 30.0,
        client: Optional[httpx.Client] = None,
    ) -> None:
        self._url = web_app_url.strip()
        self._timeout = timeout_seconds
        self._external_client = client

    @property
    def web_app_url(self) -> str:
        return self._url

    def _validate_url(self) -> str:
        if not self._url:
            raise ConfigurationError(
                "APPS_SCRIPT_WEB_APP_URL is not configured. Set your deployed Apps Script /exec URL in .env."
            )
        if not (self._url.startswith("https://") or self._url.startswith("http://")):
            raise ConfigurationError(
                f"APPS_SCRIPT_WEB_APP_URL must start with https:// (got '{self._url}')."
            )
        return self._url

    def _request(
        self,
        method: str,
        *,
        params: Optional[Dict[str, Any]] = None,
        json_body: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        url = self._validate_url()
        headers = {"Accept": "application/json"}
        if json_body is not None:
            headers["Content-Type"] = "application/json"

        try:
            if self._external_client is not None:
                response = self._external_client.request(
                    method,
                    url,
                    params=params,
                    json=json_body,
                    headers=headers,
                    follow_redirects=True,
                )
            else:
                with httpx.Client(
                    follow_redirects=True, timeout=self._timeout
                ) as client:
                    response = client.request(
                        method,
                        url,
                        params=params,
                        json=json_body,
                        headers=headers,
                    )
        except httpx.TimeoutException as exc:
            raise ConfigurationError(
                f"Apps Script request timed out after {self._timeout}s at {url}. "
                "Google Apps Script may be cold-starting or busy; please retry."
            ) from exc
        except httpx.RequestError as exc:
            raise ConfigurationError(
                f"Failed to reach Apps Script Web App at {url}: {exc}"
            ) from exc

        return self._parse_response(response)

    def _parse_response(self, response: httpx.Response) -> Dict[str, Any]:
        final_url = str(response.url)
        content_type = (response.headers.get("content-type") or "").lower()
        text = response.text or ""
        lowered = text.lower()

        is_login_page = (
            "accounts.google.com" in final_url.lower()
            or "servicelogin" in lowered
            or ("<title>sign in" in lowered and "google" in lowered)
        )
        if is_login_page:
            raise ConfigurationError(
                "Apps Script Web App returned a Google Sign-In page instead of JSON. "
                "Deploy as Web App with 'Execute as: Me' and 'Who has access: Anyone'."
            )

        is_html = "text/html" in content_type or text.lstrip().startswith("<")
        if is_html:
            if self._url.rstrip("/").endswith("/dev"):
                raise ConfigurationError(
                    "APPS_SCRIPT_WEB_APP_URL points to a '/dev' test URL which returned HTML. "
                    "Use your deployed '/exec' Web App URL with 'Execute as: Me' and "
                    "'Who has access: Anyone'."
                )
            if "script function not found" in lowered:
                raise ConfigurationError(
                    "Apps Script reported 'Script function not found'. "
                    "Ensure doGet(e) and doPost(e) are saved and deployed as a New version."
                )
            raise ConfigurationError(
                f"Apps Script returned HTML (HTTP {response.status_code}) instead of JSON. "
                "Verify your /exec URL and redeploy a New version with the JSON bridge."
            )

        try:
            data = response.json()
        except Exception as exc:
            raise ConfigurationError(
                f"Apps Script returned non-JSON payload (HTTP {response.status_code}): "
                f"{text[:160]}"
            ) from exc

        if not isinstance(data, dict):
            raise ConfigurationError("Apps Script returned unexpected JSON structure.")

        if response.status_code >= 400 and data.get("ok") is not False:
            raise ConfigurationError(
                f"Apps Script HTTP {response.status_code}: {data.get('error') or text[:160]}"
            )

        if data.get("ok") is False:
            err_msg = str(data.get("error") or "Apps Script action failed.")
            err_code = str(data.get("error_code") or "apps_script_error")
            ctx = data.get("context") if isinstance(data.get("context"), dict) else {}
            exc_cls = _ERROR_MAP.get(err_code)
            if exc_cls is not None:
                raise exc_cls(err_msg, context=ctx)
            raise OmniverseError(
                err_msg,
                status_code=int(data.get("status_code") or 502),
                error_code=err_code,
                context=ctx,
            )

        return data

    def call_get(
        self, action: str, params: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        """Execute a read/health action via Apps Script doGet (?mode=json&action=...)."""
        query = {"mode": "json", "action": action, **(params or {})}
        return self._request("GET", params=query)

    def call_post(
        self, action: str, payload: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        """Execute a JSON action via Apps Script doPost (follows 302 redirect automatically)."""
        body = {"action": action, **(payload or {})}
        return self._request("POST", json_body=body)
