"""Alerts endpoints (GET /alerts, POST /alerts/{id}/ack)."""

from datetime import datetime, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.api.deps import enforce_rate_limit, get_repo
from app.db.models import Alert
from app.db.repository import Repository
from app.schemas.api import AlertAckIn, AlertOut

router = APIRouter(prefix="/alerts", tags=["alerts"])


@router.get("", response_model=List[AlertOut], dependencies=[Depends(enforce_rate_limit)])
async def list_alerts(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    site_id: Optional[str] = Query(default=None),
    repo: Repository = Depends(get_repo),
) -> List[Alert]:
    return await repo.list_alerts(status=status_filter, site_id=site_id)


@router.post("/{alert_id}/ack", response_model=AlertOut)
async def ack_alert(
    alert_id: int,
    body: Optional[AlertAckIn] = None,
    repo: Repository = Depends(get_repo),
) -> Alert:
    alert = await repo.get_alert(alert_id)
    if not alert:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Alert not found")
    alert.status = "acked"
    alert.acked_by = body.acked_by if body else "duty-ranger"
    alert.acked_at = datetime.now(timezone.utc)
    return await repo.update_alert(alert)
