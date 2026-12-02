"""Vision detection endpoint (POST /detect)."""

import asyncio
from typing import Optional
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status

from app.api.deps import enforce_rate_limit, get_repo
from app.api.v1.exhibition import record_usb_call_alert
from app.config import get_settings
from app.db.models import Detection, RiskSnapshot
from app.db.repository import Repository
from app.services.alerts import AlertService
from app.services.risk import RiskInput, get_risk_model
from app.services.usb_phone import maybe_auto_call_usb_for_demo
from app.services.vision import get_detector
from app.services.websocket import ws_manager

router = APIRouter(tags=["vision"])


MAX_IMAGE_BYTES = 10 * 1024 * 1024  # 10 MB


@router.post("/detect", dependencies=[Depends(enforce_rate_limit)])
async def detect_fire(
    file: UploadFile = File(...),
    site_id: Optional[str] = Form(default=None),
    camera_id: str = Form(default="cam-default"),
    repo: Repository = Depends(get_repo),
) -> dict:
    detector = get_detector()
    if not detector.processing_enabled:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="AI image processing is currently stopped")

    if file.content_type and not (
        file.content_type.startswith("image/") or file.content_type == "application/octet-stream"
    ):
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"Unsupported file type '{file.content_type}'. Upload an image (JPEG/PNG/WebP).",
        )

    image_bytes = await file.read()
    if not image_bytes:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Empty image file")
    if len(image_bytes) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Image exceeds 10 MB limit")

    site = None
    if site_id:
        site = await repo.get_site(site_id)
        if not site:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found")

    try:
        res = await asyncio.to_thread(detector.detect, image_bytes, site_id=site_id, camera_id=camera_id)
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Invalid image: {exc}")

    boxes_json = [
        {
            "label": b.label,
            "confidence": b.confidence,
            "x1": b.x1,
            "y1": b.y1,
            "x2": b.x2,
            "y2": b.y2,
            "frame_w": res.image_width,
            "frame_h": res.image_height,
        }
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
                    },
                )

            if get_settings().DEMO_MODE:
                script = f"FireGuard Demo Alert! Fire detected by mobile camera at {site.name}."
                usb_res = await maybe_auto_call_usb_for_demo(site.id, script)
                if usb_res is not None:
                    await record_usb_call_alert(
                        repo=repo,
                        site_id=site.id,
                        risk_level=pred.level,
                        risk_score=pred.score,
                        to_number="USB Auto-Call",
                        recipient_name="Demo USB Phone",
                        script=script,
                        delivery_status=usb_res.status,
                        provider=usb_res.provider,
                        detail=usb_res.detail,
                    )
                    alerts_triggered += 1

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
        "frame_width": res.image_width,
        "frame_height": res.image_height,
        "annotated_image_path": res.annotated_image_path,
        "alerts_triggered": alerts_triggered,
    }
