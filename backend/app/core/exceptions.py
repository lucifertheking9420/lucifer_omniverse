"""Structured domain exceptions and FastAPI error handlers."""

from typing import Any, Dict, Optional

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException


class OmniverseError(Exception):
    """Base application error carrying HTTP status and machine-readable code."""

    status_code: int = 500
    error_code: str = "internal_error"

    def __init__(
        self,
        message: str,
        *,
        status_code: Optional[int] = None,
        error_code: Optional[str] = None,
        context: Optional[Dict[str, Any]] = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        if status_code is not None:
            self.status_code = status_code
        if error_code is not None:
            self.error_code = error_code
        self.context = context or {}


class ConfigurationError(OmniverseError):
    status_code = 503
    error_code = "configuration_error"


class UnauthorizedError(OmniverseError):
    status_code = 401
    error_code = "unauthorized"


class RowNotFoundError(OmniverseError):
    status_code = 404
    error_code = "row_not_found"


class OptimisticLockError(OmniverseError):
    status_code = 409
    error_code = "optimistic_lock_conflict"


class DuplicateEntryError(OmniverseError):
    status_code = 409
    error_code = "duplicate_entry"


class SheetCapacityError(OmniverseError):
    status_code = 409
    error_code = "sheet_capacity_full"


class ValidationRuleError(OmniverseError):
    status_code = 422
    error_code = "validation_rule_error"


class ProtectedCellError(OmniverseError):
    status_code = 500
    error_code = "protected_cell_violation"


class CatalogProviderError(OmniverseError):
    status_code = 502
    error_code = "catalog_provider_error"


class DomainNotImplementedError(OmniverseError):
    status_code = 501
    error_code = "domain_not_implemented"


def register_exception_handlers(app: FastAPI) -> None:
    """Attach structured JSON exception handlers to the FastAPI instance."""

    @app.exception_handler(OmniverseError)
    async def omniverse_error_handler(_: Request, exc: OmniverseError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "detail": exc.message,
                "error_code": exc.error_code,
                "context": exc.context,
            },
        )

    @app.exception_handler(StarletteHTTPException)
    async def http_exception_handler(
        _: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        detail = exc.detail if isinstance(exc.detail, str) else str(exc.detail)
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "detail": detail,
                "error_code": "http_error",
                "context": {"status_code": exc.status_code},
            },
        )

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(
        _: Request, exc: RequestValidationError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content={
                "detail": jsonable_encoder(exc.errors()),
                "error_code": "validation_error",
                "context": {},
            },
        )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(_: Request, exc: Exception) -> JSONResponse:
        return JSONResponse(
            status_code=500,
            content={
                "detail": f"Internal server error: {exc}",
                "error_code": "internal_error",
                "context": {"exception_type": type(exc).__name__},
            },
        )
