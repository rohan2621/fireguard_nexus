"""Vision detection endpoint (POST /detect)."""

from typing import Optional
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status

from app.api.deps import enforce_rate_limit, get_repo
from app.db.models import Detection, RiskSnapshot
from app.db.repository import Repository
from app.services.alerts import AlertService
from app.services.risk import RiskInput, get_risk_model
from app.services.vision import get_detector
from app.services.websocket import ws_manager

router = APIRouter(tags=["vision"])


@router.post("/detect", dependencies=[Depends(enforce_rate_limit)])
async def detect_fire(
    file: UploadFile = File(...),
    site_id: Optional[str] = Form(default=None),
    camera_id: str = Form(default="cam-default"),
    repo: Repository = Depends(get_repo),
) -> dict:
    image_bytes = await file.read()
    if not image_bytes:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Empty image file")

    site = None
    if site_id:
        site = await repo.get_site(site_id)
        if not site:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found")

    detector = get_detector()
    try:
        res = detector.detect(image_bytes, site_id=site_id, camera_id=camera_id)
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Invalid image: {exc}")

    boxes_json = [
        {"label": b.label, "confidence": b.confidence, "x1": b.x1, "y1": b.y1, "x2": b.x2, "y2": b.y2}
        for b in res.boxes
    ]
    det_row = await repo.add_detection(
        Detection(
            site_id=site_id,
            camera_id=camera_id,
            confidence=res.max_confidence,
            boxes=boxes_json,
            annotated_image_path=res.annotated_image_path,
            mock=res.mock,
            confirmed=res.confirmed,
        )
    )

    alerts_triggered = 0
    if site is not None:
        await ws_manager.broadcast(
            "detection",
            site.id,
            {
                "detection_id": det_row.id,
                "camera_id": camera_id,
                "confidence": res.max_confidence,
                "confirmed": res.confirmed,
                "mock": res.mock,
            },
        )
        if res.confirmed:
            latest = await repo.get_latest_telemetry(site.id)
            pred = get_risk_model().predict(
                RiskInput(
                    temperature_c=latest.temperature_c if latest else 30.0,
                    humidity_pct=latest.humidity_pct if latest else 40.0,
                    wind_speed_ms=latest.wind_speed_ms if latest else 4.0,
                    slope_deg=site.slope_deg,
                    confirmed_detection_15m=True,
                    is_real_fire=res.is_real_fire,
                )
            )
            site.current_risk_score = pred.score
            site.current_risk_level = pred.level
            await repo.update_site(site)

            factors_dicts = [{"name": f.name, "value": f.value, "contribution": f.contribution} for f in pred.factors]
            await repo.add_risk_snapshot(
                RiskSnapshot(
                    site_id=site.id,
                    score=pred.score,
                    level=pred.level,
                    factors=factors_dicts,
                    source=site.current_source,
                    model=pred.model,
                )
            )
            await ws_manager.broadcast(
                "risk_update",
                site.id,
                {"score": pred.score, "level": pred.level, "source": site.current_source, "model": pred.model},
            )
            alerts = await AlertService(repo).evaluate_and_dispatch(
                site, pred.level, pred.score, confirmed_detection=True
            )
            alerts_triggered = len(alerts)
            for a in alerts:
                await ws_manager.broadcast(
                    "alert",
                    site.id,
                    {
                        "alert_id": a.id,
                        "channel": a.channel,
                        "recipient": a.recipient,
                        "status": a.status,
                        "risk_level": a.risk_level,
                        "audio_url": a.payload.get("audio_url"),
                        "aspects_check": a.payload.get("aspects_check"),
                    },
                )

    return {
        "detection_id": det_row.id,
        "site_id": site_id,
        "camera_id": camera_id,
        "mock": res.mock,
        "is_real_model": res.is_real_model,
        "is_real_fire": res.is_real_fire,
        "prediction": res.prediction,
        "provider": res.provider,
        "confirmed": res.confirmed,
        "consecutive_hits": res.consecutive_hits,
        "confidence": res.max_confidence,
        "boxes": boxes_json,
        "annotated_image_path": res.annotated_image_path,
        "alerts_triggered": alerts_triggered,
    }
