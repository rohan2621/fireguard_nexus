"""Risk grid, NASA FIRMS hotspots, and simplified fire spread simulation endpoints."""

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.api.deps import enforce_rate_limit, get_repo
from app.db.repository import Repository
from app.schemas.api import SpreadSimIn
from app.services.online_data import NasaFirmsClient
from app.services.risk import generate_risk_grid
from app.services.spread import simulate_fire_spread

router = APIRouter(tags=["spatial"])


def _parse_bbox(bbox: str) -> tuple[float, float, float, float]:
    parts = [p.strip() for p in bbox.split(",")]
    if len(parts) != 4:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="bbox must be minLon,minLat,maxLon,maxLat",
        )
    try:
        min_lon, min_lat, max_lon, max_lat = [float(x) for x in parts]
    except ValueError:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="bbox coordinates must be numeric")
    if min_lon >= max_lon or min_lat >= max_lat:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid bbox bounds")
    return min_lon, min_lat, max_lon, max_lat


@router.get("/risk/grid", dependencies=[Depends(enforce_rate_limit)])
async def get_risk_grid(
    bbox: str = Query(default="84.2,27.4,84.6,27.7", description="minLon,minLat,maxLon,maxLat"),
    repo: Repository = Depends(get_repo),
) -> dict:
    min_lon, min_lat, max_lon, max_lat = _parse_bbox(bbox)
    sites = await repo.list_sites()
    hotspots = await NasaFirmsClient().fetch_hotspots_bbox(min_lon, min_lat, max_lon, max_lat)
    return generate_risk_grid(min_lon, min_lat, max_lon, max_lat, sites, hotspots)


@router.get("/hotspots", dependencies=[Depends(enforce_rate_limit)])
async def get_hotspots(
    bbox: str = Query(default="80.0,26.3,88.2,30.5", description="minLon,minLat,maxLon,maxLat"),
) -> dict:
    min_lon, min_lat, max_lon, max_lat = _parse_bbox(bbox)
    hotspots = await NasaFirmsClient().fetch_hotspots_bbox(min_lon, min_lat, max_lon, max_lat)
    return {
        "count": len(hotspots),
        "note": "NASA FIRMS VIIRS/MODIS hotspots lag by hours; they confirm active fires rather than providing instant ignition alerts.",
        "hotspots": hotspots,
    }


@router.post("/simulate/spread", dependencies=[Depends(enforce_rate_limit)])
async def post_simulate_spread(body: SpreadSimIn, repo: Repository = Depends(get_repo)) -> dict:
    sites = await repo.list_sites()
    authorities = await repo.list_authorities(active_only=True)
    return simulate_fire_spread(
        lat=body.lat,
        lon=body.lon,
        wind_speed_ms=body.wind_speed_ms,
        wind_dir_deg=body.wind_dir_deg,
        humidity_pct=body.humidity_pct,
        slope_deg=body.slope_deg,
        sites=sites,
        authorities=authorities,
    )
