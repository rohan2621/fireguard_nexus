"""Dashboard summary statistics endpoint (GET /stats)."""

from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends

from app.api.deps import enforce_rate_limit, get_repo
from app.config import get_settings
from app.db.repository import Repository
from app.schemas.api import StatsOut
from app.services.risk import RISK_LEVELS

router = APIRouter(tags=["stats"])


@router.get("/stats", response_model=StatsOut, dependencies=[Depends(enforce_rate_limit)])
async def get_stats(repo: Repository = Depends(get_repo)) -> StatsOut:
    sites = await repo.list_sites()
    alerts = await repo.list_alerts()
    devices = await repo.list_devices()
    stale_min = get_settings().HYBRID_STALE_MINUTES

    sites_by_level = {lvl: 0 for lvl in RISK_LEVELS}
    total_risk = 0.0
    for s in sites:
        sites_by_level[s.current_risk_level] = sites_by_level.get(s.current_risk_level, 0) + 1
        total_risk += s.current_risk_score

    active_alerts = sum(1 for a in alerts if a.status != "acked")

    now = datetime.now(timezone.utc)
    devices_online = 0
    for d in devices:
        if d.last_seen_at is not None:
            last_seen = d.last_seen_at
            if last_seen.tzinfo is None:
                last_seen = last_seen.replace(tzinfo=timezone.utc)
            if (now - last_seen) <= timedelta(minutes=stale_min):
                devices_online += 1

    avg_risk = round(total_risk / len(sites), 1) if sites else 0.0
    return StatsOut(
        sites_by_level=sites_by_level,
        active_alerts=active_alerts,
        devices_online=devices_online,
        avg_risk=avg_risk,
    )
