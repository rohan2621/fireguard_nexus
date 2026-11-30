"""Sites CRUD, risk breakdown, telemetry history, and 48h Open-Meteo forecast."""

import uuid
from datetime import datetime, timedelta, timezone
from typing import List
from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.api.deps import enforce_rate_limit, get_repo
from app.config import get_settings
from app.db.models import Site
from app.db.repository import Repository
from app.schemas.api import RiskFactorOut, RiskResponse, SiteCreate, SiteOut, SiteUpdate, TelemetryOut
from app.services.online_data import OpenMeteoClient

router = APIRouter(prefix="/sites", tags=["sites"])


@router.get("", response_model=List[SiteOut], dependencies=[Depends(enforce_rate_limit)])
async def list_sites(repo: Repository = Depends(get_repo)) -> List[Site]:
    return await repo.list_sites()


@router.post("", response_model=SiteOut, status_code=status.HTTP_201_CREATED)
async def create_site(body: SiteCreate, repo: Repository = Depends(get_repo)) -> Site:
    site_id = body.id or f"site-{uuid.uuid4().hex[:8]}"
    existing = await repo.get_site(site_id)
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Site ID already exists")
    site = Site(
        id=site_id,
        name=body.name,
        district=body.district,
        province=body.province,
        lat=body.lat,
        lon=body.lon,
        elevation_m=body.elevation_m,
        slope_deg=body.slope_deg,
        data_mode=body.data_mode,
    )
    return await repo.create_site(site)


@router.get("/{site_id}", response_model=SiteOut, dependencies=[Depends(enforce_rate_limit)])
async def get_site(site_id: str, repo: Repository = Depends(get_repo)) -> Site:
    site = await repo.get_site(site_id)
    if not site:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found")
    return site


@router.patch("/{site_id}", response_model=SiteOut)
async def update_site(site_id: str, body: SiteUpdate, repo: Repository = Depends(get_repo)) -> Site:
    site = await repo.get_site(site_id)
    if not site:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found")
    for field, val in body.model_dump(exclude_unset=True).items():
        setattr(site, field, val)
    return await repo.update_site(site)


@router.delete("/{site_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_site(site_id: str, repo: Repository = Depends(get_repo)) -> None:
    deleted = await repo.delete_site(site_id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found")


@router.get("/{site_id}/risk", response_model=RiskResponse, dependencies=[Depends(enforce_rate_limit)])
async def get_site_risk(site_id: str, repo: Repository = Depends(get_repo)) -> RiskResponse:
    site = await repo.get_site(site_id)
    if not site:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found")

    snap = await repo.get_latest_risk_snapshot(site_id)
    settings = get_settings()

    # Check if hybrid site's sensor has gone stale (>5 min)
    effective_source = site.current_source
    if site.data_mode == "hybrid" and effective_source == "sensor":
        latest_sensor = await repo.get_latest_telemetry(site_id, source="sensor")
        if latest_sensor:
            ts = latest_sensor.ts
            if ts.tzinfo is None:
                ts = ts.replace(tzinfo=timezone.utc)
            if datetime.now(timezone.utc) - ts > timedelta(minutes=settings.HYBRID_STALE_MINUTES):
                effective_source = "online"

    if snap is None:
        from app.services.risk import RiskInput, get_risk_model

        pred = get_risk_model().predict(
            RiskInput(temperature_c=25.0, humidity_pct=50.0, wind_speed_ms=3.0, slope_deg=site.slope_deg)
        )
        factors = [RiskFactorOut(name=f.name, value=f.value, contribution=f.contribution) for f in pred.factors]
        return RiskResponse(
            score=pred.score,
            level=pred.level,  # type: ignore
            factors=factors,
            source=effective_source,  # type: ignore
            model=pred.model,
            updated_at=site.updated_at,
        )

    factors = [RiskFactorOut(**f) for f in snap.factors]
    return RiskResponse(
        score=site.current_risk_score,
        level=site.current_risk_level,  # type: ignore
        factors=factors,
        source=effective_source,  # type: ignore
        model=snap.model,
        updated_at=snap.created_at,
    )


@router.get("/{site_id}/history", response_model=List[TelemetryOut], dependencies=[Depends(enforce_rate_limit)])
async def get_site_history(
    site_id: str,
    hours: int = Query(default=24, ge=1, le=168),
    repo: Repository = Depends(get_repo),
) -> list:
    site = await repo.get_site(site_id)
    if not site:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found")
    return await repo.get_telemetry_history(site_id, hours=hours)


@router.get("/{site_id}/forecast", dependencies=[Depends(enforce_rate_limit)])
async def get_site_forecast(site_id: str, repo: Repository = Depends(get_repo)) -> dict:
    site = await repo.get_site(site_id)
    if not site:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found")
    client = OpenMeteoClient()
    weather = await client.fetch_site_weather(site.id, site.lat, site.lon)
    return {
        "site_id": site.id,
        "site_name": site.name,
        "source": weather.get("source", "online"),
        "elevation_m": weather.get("elevation_m") or site.elevation_m,
        "current": {
            "temperature_c": weather.get("temperature_c"),
            "humidity_pct": weather.get("humidity_pct"),
            "wind_speed_ms": weather.get("wind_speed_ms"),
            "wind_dir_deg": weather.get("wind_dir_deg"),
            "precip_7d_mm": weather.get("precip_7d_mm"),
            "soil_moisture": weather.get("soil_moisture"),
        },
        "forecast_48h": weather.get("forecast_48h", []),
    }
