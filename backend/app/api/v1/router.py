"""API v1 router aggregation."""

from fastapi import APIRouter

from app.api.v1 import (
    alerts,
    auth,
    authorities,
    calls,
    demo,
    detect,
    devices,
    exhibition,
    health,
    risk_grid,
    sites,
    stats,
    streams,
    telemetry,
    ws,
)

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(sites.router)
api_router.include_router(telemetry.router)
api_router.include_router(devices.router)
api_router.include_router(authorities.router)
api_router.include_router(alerts.router)
api_router.include_router(calls.router)
api_router.include_router(risk_grid.router)
api_router.include_router(detect.router)
api_router.include_router(demo.router)
api_router.include_router(exhibition.api_router_exhibition)
api_router.include_router(streams.router)
api_router.include_router(stats.router)
api_router.include_router(ws.router)
