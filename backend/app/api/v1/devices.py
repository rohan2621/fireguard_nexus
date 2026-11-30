"""Devices endpoints (GET/POST /devices) with online/offline status derived from last_seen_at."""

from datetime import datetime, timedelta, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.api.deps import enforce_rate_limit, get_repo
from app.config import get_settings
from app.db.models import Device
from app.db.repository import Repository
from app.schemas.api import DeviceCreate, DeviceOut

router = APIRouter(prefix="/devices", tags=["devices"])


def _to_device_out(d: Device, stale_minutes: int) -> DeviceOut:
    online = False
    if d.last_seen_at is not None:
        last_seen = d.last_seen_at
        if last_seen.tzinfo is None:
            last_seen = last_seen.replace(tzinfo=timezone.utc)
        online = (datetime.now(timezone.utc) - last_seen) <= timedelta(minutes=stale_minutes)
    return DeviceOut(
        id=d.id,
        site_id=d.site_id,
        name=d.name,
        simulated=d.simulated,
        online=online,
        lat=d.lat,
        lon=d.lon,
        battery_pct=d.battery_pct,
        last_seen_at=d.last_seen_at,
    )


@router.get("", response_model=List[DeviceOut], dependencies=[Depends(enforce_rate_limit)])
async def list_devices(
    site_id: Optional[str] = Query(default=None),
    repo: Repository = Depends(get_repo),
) -> List[DeviceOut]:
    stale_min = get_settings().HYBRID_STALE_MINUTES
    devices = await repo.list_devices(site_id=site_id)
    return [_to_device_out(d, stale_min) for d in devices]


@router.post("", response_model=DeviceOut, status_code=status.HTTP_201_CREATED)
async def create_device(body: DeviceCreate, repo: Repository = Depends(get_repo)) -> DeviceOut:
    if await repo.get_device(body.id):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Device ID already exists")
    site = await repo.get_site(body.site_id)
    if not site:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target site_id not found")
    dev = Device(
        id=body.id,
        site_id=body.site_id,
        name=body.name,
        api_key=get_settings().DEVICE_API_KEY,
        simulated=body.simulated,
        lat=body.lat or site.lat,
        lon=body.lon or site.lon,
    )
    saved = await repo.create_device(dev)
    return _to_device_out(saved, get_settings().HYBRID_STALE_MINUTES)
