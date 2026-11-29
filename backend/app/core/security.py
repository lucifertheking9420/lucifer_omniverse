"""Optional authentication middleware/dependency for future public publishing."""

import hmac
from typing import Optional

import jwt
from fastapi import Depends, Header, Security
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import Settings, get_settings
from app.core.exceptions import ConfigurationError, UnauthorizedError

_bearer_scheme = HTTPBearer(auto_error=False)


async def verify_auth(
    settings: Settings = Depends(get_settings),
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
    bearer: Optional[HTTPAuthorizationCredentials] = Security(_bearer_scheme),
) -> Optional[str]:
    """Validate API key or JWT Bearer token when AUTH_ENABLED=true.

    Returns the authenticated subject/method or None when auth is disabled.
    """
    if not settings.auth_enabled:
        return None

    has_api_key_cfg = bool(settings.api_key)
    has_jwt_cfg = bool(settings.jwt_secret)
    if not has_api_key_cfg and not has_jwt_cfg:
        raise ConfigurationError(
            "AUTH_ENABLED=true requires API_KEY or JWT_SECRET to be configured."
        )

    if x_api_key and has_api_key_cfg:
        if hmac.compare_digest(x_api_key, settings.api_key):
            return "api_key"
        raise UnauthorizedError("Invalid API key.")

    if bearer and bearer.credentials and has_jwt_cfg:
        try:
            payload = jwt.decode(
                bearer.credentials,
                settings.jwt_secret,
                algorithms=[settings.jwt_algorithm],
            )
            return str(payload.get("sub") or "jwt_user")
        except jwt.PyJWTError as exc:
            raise UnauthorizedError("Invalid or expired bearer token.") from exc

    raise UnauthorizedError("Authentication required. Provide X-API-Key or Bearer token.")
