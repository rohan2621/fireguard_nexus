"""Telemetry ingestion endpoint (POST /telemetry)."""

from fastapi import APIRouter, Depends, Header, HTTPException, status

from app.api.deps import enforce_rate_limit, get_repo
from app.db.repository import Repository
from app.schemas.api import TelemetryIn
from app.services.ingestion import HttpIngestionAdapter

router = APIRouter(tags=["telemetry"])


@router.post("/telemetry", dependencies=[Depends(enforce_rate_limit)])
async def ingest_telemetry(
    body: TelemetryIn,
    x_device_key: str = Header(..., alias="X-Device-Key"),
    repo: Repository = Depends(get_repo),
) -> dict:
    adapter = HttpIngestionAdapter(repo)
    try:
        return await adapter.ingest(body, x_device_key)
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc))
