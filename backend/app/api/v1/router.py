"""API v1 router aggregation."""

from fastapi import APIRouter

from app.api.v1 import anime, catalog, domains, health, watch

api_v1_router = APIRouter()
api_v1_router.include_router(health.router)
api_v1_router.include_router(domains.router)
api_v1_router.include_router(anime.router)
api_v1_router.include_router(catalog.router)
api_v1_router.include_router(watch.router)
