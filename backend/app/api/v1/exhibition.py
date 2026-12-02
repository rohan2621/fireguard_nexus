"""Exhibition 2-stage fusion endpoint & self-contained Control Center + Phone Satellite Cam UI."""

from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
import re
from typing import Any, Dict, List, Optional
import uuid
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import FileResponse, HTMLResponse, Response
from pydantic import BaseModel, Field

from app.api.deps import get_repo
from app.config import get_settings
from app.db.models import Alert
from app.db.repository import Repository
from app.services.alerts import AlertService
from app.services.cache import get_cache
from app.services.risk import RiskInput, get_risk_model, score_to_level
from app.services.serial_bridge import get_serial_manager
from app.services.usb_phone import (
    clean_phone_number,
    get_usb_phone_status,
    maybe_auto_call_usb_for_demo,
    place_usb_phone_call,
    set_demo_auto_call_config,
    setup_usb_camera_bridge,
)
from app.services.vision import get_detector
from app.services.voice_tts import (
    list_available_voices,
    synthesize_preview_bytes,
    synthesize_to_file,
)
from app.services.websocket import ws_manager

api_router_exhibition = APIRouter(prefix="/exhibition", tags=["exhibition"])
ui_router = APIRouter(tags=["exhibition-ui"])


@dataclass
class ExhibitionThresholds:
    camera_warn_conf: float
    camera_confirm_conf: float
    temp_threshold_c: float
    humidity_dry_threshold_pct: float
    smoke_threshold_raw: int
    sensor_stale_minutes: int
    camera_stale_minutes: int


_thresholds: Optional[ExhibitionThresholds] = None


def get_exhibition_thresholds() -> ExhibitionThresholds:
    global _thresholds
    if _thresholds is None:
        s = get_settings()
        _thresholds = ExhibitionThresholds(
            camera_warn_conf=float(s.VISION_CONFIDENCE_THRESHOLD),
            camera_confirm_conf=0.60,
            temp_threshold_c=32.0,
            humidity_dry_threshold_pct=45.0,
            smoke_threshold_raw=300,
            sensor_stale_minutes=int(s.HYBRID_STALE_MINUTES),
            camera_stale_minutes=5,
        )
    return _thresholds


def compute_exhibition_risk(
    camera_conf: Optional[float],
    camera_confirmed: bool,
    temperature_c: Optional[float],
    humidity_pct: Optional[float],
    smoke_raw: Optional[int],
    *,
    camera_fresh: bool = True,
    sensor_fresh: bool = True,
    thresholds: Optional[ExhibitionThresholds] = None,
) -> dict:
    """Calculate 0-100 risk & 8-state verification verdict strictly from real active sensors."""
    cfg = thresholds or get_exhibition_thresholds()
    has_camera = camera_conf is not None
    has_therm = temperature_c is not None and humidity_pct is not None
    has_smoke = smoke_raw is not None

    cam_pts = (
        40.0
        if camera_confirmed
        else round(min(40.0, max(0.0, float(camera_conf)) * 40.0), 1)
    ) if has_camera else 0.0

    if has_therm:
        heat_pts = max(0.0, min(20.0, (float(temperature_c) - 22.0) * 1.15))
        dry_pts = max(0.0, min(10.0, (70.0 - float(humidity_pct)) * 0.22))
        therm_pts = round(min(30.0, heat_pts + dry_pts), 1)
    else:
        therm_pts = 0.0

    smoke_pts = (
        round(max(0.0, min(30.0, (float(smoke_raw) / max(300.0, cfg.smoke_threshold_raw * 2.15)) * 30.0)), 1)
        if has_smoke
        else 0.0
    )

    active_max = (40 if has_camera else 0) + (30 if has_therm else 0) + (30 if has_smoke else 0)
    raw_earned = cam_pts + therm_pts + smoke_pts
    total = round(min(100.0, (raw_earned / active_max) * 100.0), 1) if active_max > 0 else 0.0
    level = score_to_level(total)

    cam_positive = bool(camera_confirmed or (camera_conf is not None and camera_conf >= cfg.camera_warn_conf))
    therm_positive = bool(
        has_therm
        and (
            float(temperature_c) >= cfg.temp_threshold_c
            or (float(temperature_c) >= (cfg.temp_threshold_c - 3.0) and float(humidity_pct) <= cfg.humidity_dry_threshold_pct)
        )
    )
    smoke_positive = bool(has_smoke and int(smoke_raw) >= cfg.smoke_threshold_raw)
    positives = int(cam_positive) + int(therm_positive) + int(smoke_positive)
    active_sensors = int(has_camera) + int(has_therm) + int(has_smoke)
    sensor_positive = therm_positive or smoke_positive

    # Explicit 8-state verification logic (no single unreliable reading -> FIRE_CONFIRMED)
    real_fire = bool(
        (cam_positive and sensor_positive)
        or (camera_confirmed and (sensor_positive or (not has_therm and not has_smoke)))
        or (therm_positive and smoke_positive)
        or (has_camera and not has_therm and not has_smoke and float(camera_conf or 0.0) >= cfg.camera_confirm_conf)
    )

    detector_err = get_detector().last_error
    if detector_err and not has_camera and not has_therm and not has_smoke:
        system_state = "SYSTEM_ERROR"
        explanation = f"Vision detector reported error: {detector_err}"
    elif real_fire:
        system_state = "FIRE_CONFIRMED"
        if cam_positive and sensor_positive:
            explanation = "Two-stage corroboration: AI camera AND ground sensors both detect active fire conditions."
        elif therm_positive and smoke_positive:
            explanation = "Ground sensors corroborated: both heat spike and smoke threshold exceeded."
        else:
            explanation = "Multi-frame confirmed fire vision detection with no conflicting offline hardware."
    elif cam_positive and has_camera:
        system_state = "POSSIBLE_FIRE" if float(camera_conf or 0.0) >= cfg.camera_confirm_conf else "IMAGE_WARNING"
        explanation = (
            f"Camera AI flagged flame ({round(float(camera_conf or 0.0) * 100)}% vs "
            f"{round(cfg.camera_warn_conf * 100)}% warn threshold); awaiting environmental sensor corroboration."
        )
    elif sensor_positive:
        system_state = "SENSOR_WARNING"
        explanation = "DHT/MQ-2 environmental threshold exceeded; awaiting visual confirmation from camera AI."
    elif not has_camera or not camera_fresh:
        system_state = "CAMERA_OFFLINE" if (has_therm or has_smoke) else "CAMERA_OFFLINE"
        explanation = "No fresh camera frames within window; connect USB Phone Camera or start webcam."
    elif (not has_therm or not sensor_fresh) and not has_smoke:
        system_state = "SENSOR_OFFLINE"
        explanation = "Camera feed active and clear, but Arduino DHT11/MQ-2 sensors are offline or stale."
    else:
        system_state = "NORMAL"
        explanation = "All connected AI camera and environmental sensors are within normal operating thresholds."

    if active_max == 0:
        decision = "NO_REAL_SENSOR_DATA"
    elif real_fire:
        decision = "CONFIRMED_FIRE_CALL_OFFICERS"
    elif positives >= 1:
        decision = "ELEVATED_MONITORING"
    else:
        decision = "ALL_CLEAR"

    return {
        "score": total,
        "level": level,
        "system_state": system_state,
        "decision_explanation": explanation,
        "active_sensors": active_sensors,
        "active_max": active_max,
        "real_fire": real_fire,
        "breakdown": {
            "camera_pts": cam_pts,
            "camera_max": 40 if has_camera else 0,
            "thermometer_pts": therm_pts,
            "thermometer_max": 30 if has_therm else 0,
            "smoke_pts": smoke_pts,
            "smoke_max": 30 if has_smoke else 0,
        },
        "consensus": {
            "camera_positive": cam_positive,
            "thermometer_positive": therm_positive,
            "smoke_positive": smoke_positive,
            "positive_count": positives,
            "decision": decision,
        },
    }


@api_router_exhibition.get("/readings")
async def get_exhibition_readings(
    site_id: str = Query(default="site-chitwan-kasara"),
    repo: Repository = Depends(get_repo),
) -> dict:
    """Return latest real Camera, Thermometer, Smoke readings, verification state, & system overview."""
    site = await repo.get_site(site_id)
    if not site:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found")

    cfg = get_exhibition_thresholds()
    now = datetime.now(timezone.utc)

    recent_dets = await repo.get_recent_detections(site_id, minutes=60)
    latest_det = recent_dets[0] if recent_dets else None
    has_frame = bool(
        latest_det and latest_det.annotated_image_path and Path(latest_det.annotated_image_path).exists()
    )

    latest_tel = await repo.get_latest_telemetry(site_id, source="sensor", exclude_simulated=True)
    if latest_tel is not None:
        tel_ts_check = latest_tel.ts if latest_tel.ts.tzinfo else latest_tel.ts.replace(tzinfo=timezone.utc)
        if (now - tel_ts_check) > timedelta(minutes=60):
            latest_tel = None
    smoke_cache = await get_cache().get(f"smoke:{site_id}")
    has_smoke = bool(smoke_cache and "smoke_raw" in smoke_cache)
    smoke_raw = int(smoke_cache["smoke_raw"]) if has_smoke else None

    temp_c = round(float(latest_tel.temperature_c), 1) if latest_tel else None
    humidity_pct = round(float(latest_tel.humidity_pct), 1) if latest_tel else None
    wind_ms = round(float(latest_tel.wind_speed_ms), 1) if latest_tel else None

    sensor_fresh = False
    sensor_ts = None
    if latest_tel is not None:
        ts = latest_tel.ts if latest_tel.ts.tzinfo else latest_tel.ts.replace(tzinfo=timezone.utc)
        sensor_ts = ts.isoformat()
        sensor_fresh = (now - ts) <= timedelta(minutes=cfg.sensor_stale_minutes)

    cam_conf = round(float(latest_det.confidence), 3) if latest_det else None
    cam_confirmed = bool(latest_det.confirmed) if latest_det else False
    if latest_det is None:
        cam_pred = "NO_DATA"
    elif cam_confirmed:
        cam_pred = "REAL_FIRE"
    elif cam_conf is not None and cam_conf >= cfg.camera_warn_conf:
        cam_pred = "SUSPECTED_FIRE"
    else:
        cam_pred = "NO_FIRE"

    cam_ts = None
    camera_fresh = False
    if latest_det is not None and latest_det.created_at is not None:
        dts = (
            latest_det.created_at
            if latest_det.created_at.tzinfo
            else latest_det.created_at.replace(tzinfo=timezone.utc)
        )
        cam_ts = dts.isoformat()
        camera_fresh = (now - dts) <= timedelta(minutes=cfg.camera_stale_minutes)

    calculated = compute_exhibition_risk(
        camera_conf=cam_conf,
        camera_confirmed=cam_confirmed,
        temperature_c=temp_c,
        humidity_pct=humidity_pct,
        smoke_raw=smoke_raw,
        camera_fresh=camera_fresh,
        sensor_fresh=sensor_fresh or has_smoke,
        thresholds=cfg,
    )

    ai_status = get_detector().get_status()
    serial_status = get_serial_manager().get_status()

    det_boxes = list(latest_det.boxes or []) if latest_det else []
    first_box = det_boxes[0] if det_boxes and isinstance(det_boxes[0], dict) else {}
    frame_w = int(first_box.get("frame_w") or 480)
    frame_h = int(first_box.get("frame_h") or 360)

    return {
        "site_id": site.id,
        "site_name": site.name,
        "camera": {
            "has_reading": latest_det is not None,
            "camera_id": latest_det.camera_id if latest_det else None,
            "confidence": cam_conf,
            "confirmed": cam_confirmed,
            "prediction": cam_pred,
            "mock": bool(latest_det.mock) if latest_det else False,
            "boxes_count": len(det_boxes),
            "boxes": det_boxes,
            "frame_width": frame_w,
            "frame_height": frame_h,
            "has_frame": has_frame,
            "frame_url": f"/api/v1/exhibition/latest-frame/{site.id}" if has_frame else None,
            "camera_fresh": camera_fresh,
            "ts": cam_ts,
        },
        "thermometer": {
            "has_reading": latest_tel is not None,
            "device_id": latest_tel.device_id if latest_tel else None,
            "temperature_c": temp_c,
            "humidity_pct": humidity_pct,
            "wind_speed_ms": wind_ms,
            "heat_spike": temp_c is not None and temp_c >= cfg.temp_threshold_c,
            "sensor_fresh": sensor_fresh,
            "ts": sensor_ts,
        },
        "smoke_detector": {
            "has_reading": has_smoke,
            "device_id": smoke_cache.get("device_id") if smoke_cache else None,
            "smoke_raw": smoke_raw,
            "smoke_detected": smoke_raw is not None and smoke_raw >= cfg.smoke_threshold_raw,
            "ts": smoke_cache.get("ts") if smoke_cache else None,
        },
        "calculated_risk": calculated,
        "thresholds": asdict(cfg),
        "system_overview": {
            "operational_status": "DEMO_MODE" if get_settings().DEMO_MODE else "PRODUCTION_MODE",
            "demo_mode": get_settings().DEMO_MODE,
            "arduino_connected": serial_status["connected"],
            "arduino_port": serial_status["port"],
            "ai": ai_status,
            "last_image_at": cam_ts,
            "last_sensor_at": sensor_ts or (smoke_cache.get("ts") if smoke_cache else None),
        },
        "site_risk": {
            "score": site.current_risk_score,
            "level": site.current_risk_level,
            "source": site.current_source,
        },
    }


@api_router_exhibition.get("/latest-frame/{site_id}")
async def get_latest_exhibition_frame(site_id: str, repo: Repository = Depends(get_repo)) -> FileResponse:
    """Serve the latest annotated camera detection JPEG for the exhibition Demo dashboard."""
    recent_dets = await repo.get_recent_detections(site_id, minutes=60)
    latest_det = recent_dets[0] if recent_dets else None
    if not latest_det or not latest_det.annotated_image_path:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No camera frame detected yet")
    img_path = Path(latest_det.annotated_image_path)
    if not img_path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Annotated frame file missing")
    return FileResponse(str(img_path), media_type="image/jpeg")


class SerialConnectIn(BaseModel):
    port: Optional[str] = None
    baud: int = Field(default=9600, ge=1200, le=115200)


class AiToggleIn(BaseModel):
    enabled: bool


class ThresholdConfigIn(BaseModel):
    camera_warn_conf: Optional[float] = Field(default=None, ge=0.1, le=0.95)
    camera_confirm_conf: Optional[float] = Field(default=None, ge=0.2, le=0.99)
    temp_threshold_c: Optional[float] = Field(default=None, ge=20.0, le=70.0)
    humidity_dry_threshold_pct: Optional[float] = Field(default=None, ge=10.0, le=90.0)
    smoke_threshold_raw: Optional[int] = Field(default=None, ge=50, le=1020)
    sensor_stale_minutes: Optional[int] = Field(default=None, ge=1, le=60)
    camera_stale_minutes: Optional[int] = Field(default=None, ge=1, le=60)


class DemoModeToggleIn(BaseModel):
    enabled: bool


@api_router_exhibition.get("/serial/ports")
async def list_serial_ports() -> dict:
    """List physical USB serial COM ports detected on the laptop."""
    mgr = get_serial_manager()
    return {"ports": mgr.list_ports(), "status": mgr.get_status()}


@api_router_exhibition.get("/serial/status")
async def serial_bridge_status() -> dict:
    """Return real Arduino USB serial reader connection state."""
    return get_serial_manager().get_status()


@api_router_exhibition.post("/serial/connect")
async def connect_serial_bridge(body: SerialConnectIn) -> dict:
    """Connect FastAPI background serial reader to an Arduino COM port."""
    import asyncio

    mgr = get_serial_manager()
    try:
        return mgr.connect(port=body.port, baud=body.baud, loop=asyncio.get_running_loop())
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@api_router_exhibition.post("/serial/disconnect")
async def disconnect_serial_bridge() -> dict:
    """Disconnect Arduino USB serial reader and release COM port cleanly."""
    return get_serial_manager().disconnect()


@api_router_exhibition.get("/ai/status")
async def get_ai_detector_status() -> dict:
    """Return real AI vision model status, provider, latency, & processing state."""
    return get_detector().get_status()


@api_router_exhibition.post("/ai/toggle")
async def toggle_ai_processing(body: AiToggleIn) -> dict:
    """Start or pause AI camera frame inference."""
    return get_detector().set_processing_enabled(body.enabled)


@api_router_exhibition.post("/camera/reset")
async def reset_exhibition_camera(
    site_id: str = Query(default="site-chitwan-kasara"),
    repo: Repository = Depends(get_repo),
) -> dict:
    """Clear stored camera detections & reset detector streak/risk after closing camera."""
    site = await repo.get_site(site_id)
    if not site:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found")

    cleared = await repo.clear_site_detections(site_id)
    detector = get_detector()
    for cam_id in ("smartphone-satellite", "usb-mobile-camera", "phone-pwa", "cam-default", "cctv-video-player"):
        detector.reset_streak(site_id, cam_id)

    latest = await repo.get_latest_telemetry(site.id)
    pred = get_risk_model().predict(
        RiskInput(
            temperature_c=latest.temperature_c if latest else 24.0,
            humidity_pct=latest.humidity_pct if latest else 55.0,
            wind_speed_ms=latest.wind_speed_ms if latest else 3.0,
            days_since_rain=float(latest.precip_7d_mm == 0.0) * 5.0 if latest and latest.precip_7d_mm is not None else 3.0,
            soil_moisture=latest.soil_moisture if latest and latest.soil_moisture is not None else 0.25,
            slope_deg=site.slope_deg,
            confirmed_detection_15m=False,
            is_real_fire=False,
        )
    )
    site.current_risk_score = pred.score
    site.current_risk_level = pred.level
    site.last_alert_level = None
    site.last_alert_at = None
    await repo.update_site(site)

    await ws_manager.broadcast(
        "detection",
        site.id,
        {"reset": True, "confidence": 0.0, "confirmed": False},
    )
    await ws_manager.broadcast(
        "risk_update",
        site.id,
        {"score": pred.score, "level": pred.level, "source": site.current_source, "model": pred.model},
    )
    return {
        "ok": True,
        "site_id": site_id,
        "cleared_detections": cleared,
        "risk_score": pred.score,
        "risk_level": pred.level,
    }


@api_router_exhibition.get("/config")
async def get_exhibition_config() -> dict:
    """Return current configurable fire detection thresholds and demo mode flag."""
    cfg = get_exhibition_thresholds()
    return {**asdict(cfg), "demo_mode": get_settings().DEMO_MODE}


@api_router_exhibition.post("/config")
async def update_exhibition_config(body: ThresholdConfigIn) -> dict:
    """Update configurable verification thresholds at runtime."""
    cfg = get_exhibition_thresholds()
    for field_name, val in body.model_dump(exclude_unset=True).items():
        if val is not None and hasattr(cfg, field_name):
            setattr(cfg, field_name, val)
    return {**asdict(cfg), "demo_mode": get_settings().DEMO_MODE}


@api_router_exhibition.post("/demo-mode")
async def toggle_demo_mode(body: DemoModeToggleIn) -> dict:
    """Toggle DEMO_MODE setting cleanly at runtime."""
    s = get_settings()
    s.DEMO_MODE = bool(body.enabled)
    return {"demo_mode": s.DEMO_MODE}


@api_router_exhibition.get("/events")
async def get_exhibition_event_history(
    site_id: str = Query(default="site-chitwan-kasara"),
    limit: int = Query(default=25, ge=5, le=100),
    repo: Repository = Depends(get_repo),
) -> dict:
    """Return real unified event history (AI detections, real telemetry, & alerts) for the site."""
    site = await repo.get_site(site_id)
    if not site:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found")

    dets = await repo.get_recent_detections(site_id, minutes=180)
    tels = [t for t in await repo.get_telemetry_history(site_id, hours=6) if not t.simulated]
    alerts = await repo.list_alerts(site_id=site_id)

    events: List[Dict[str, Any]] = []
    for d in dets[:limit]:
        dts = d.created_at if d.created_at and d.created_at.tzinfo else (d.created_at.replace(tzinfo=timezone.utc) if d.created_at else datetime.now(timezone.utc))
        events.append(
            {
                "kind": "detection",
                "id": f"det-{d.id}",
                "ts": dts.isoformat(),
                "title": f"Camera AI ({d.camera_id})",
                "detail": f"Confidence {(d.confidence * 100):.1f}% • Confirmed={d.confirmed} • Boxes={len(d.boxes or [])}",
                "status": "FIRE_CONFIRMED" if d.confirmed else ("IMAGE_WARNING" if d.confidence >= get_exhibition_thresholds().camera_warn_conf else "NORMAL"),
                "mock": bool(d.mock),
            }
        )
    for t in tels[-limit:]:
        tts = t.ts if t.ts.tzinfo else t.ts.replace(tzinfo=timezone.utc)
        events.append(
            {
                "kind": "telemetry",
                "id": f"tel-{t.id}",
                "ts": tts.isoformat(),
                "title": f"Sensor ({t.device_id or t.source})",
                "detail": f"Temp {t.temperature_c:.1f}°C • Humidity {t.humidity_pct:.0f}% • Wind {t.wind_speed_ms:.1f} m/s",
                "status": "SENSOR_WARNING" if t.temperature_c >= get_exhibition_thresholds().temp_threshold_c else "NORMAL",
                "mock": False,
            }
        )
    for a in alerts[:limit]:
        ats = a.created_at if a.created_at and a.created_at.tzinfo else (a.created_at.replace(tzinfo=timezone.utc) if a.created_at else datetime.now(timezone.utc))
        events.append(
            {
                "kind": "alert",
                "id": f"al-{a.id}",
                "ts": ats.isoformat(),
                "title": f"Alert [{a.channel.upper()}] → {a.recipient}",
                "detail": f"Risk {a.risk_level} ({a.risk_score}/100)",
                "status": a.status.upper(),
                "mock": a.status == "dry_run",
            }
        )

    events.sort(key=lambda e: e["ts"], reverse=True)
    return {"site_id": site_id, "events": events[:limit]}


def _ensure_demo_mode() -> None:
    if not get_settings().DEMO_MODE:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="USB phone integration is only enabled in demo mode (DEMO_MODE=true)",
        )


class UsbBridgeIn(BaseModel):
    site_id: str = Field(default="site-chitwan-kasara", min_length=2, max_length=100)
    open_on_phone: bool = True


class UsbCallIn(BaseModel):
    to_number: str = Field(..., min_length=7, max_length=32)
    recipient_name: str = Field(default="Demo Alert Contact", min_length=1, max_length=160)
    site_id: str = Field(default="site-chitwan-kasara", min_length=2, max_length=100)
    script: str = Field(
        default="FireGuard Demo Alert! Confirmed fire detected by smartphone camera over USB.",
        min_length=2,
        max_length=1000,
    )


class UsbAutoCallIn(BaseModel):
    enabled: bool
    phone_number: str = Field(default="", max_length=32)
    cooldown_sec: int = Field(default=60, ge=15, le=600)


async def record_usb_call_alert(
    repo: Repository,
    site_id: str,
    risk_level: str,
    risk_score: float,
    to_number: str,
    recipient_name: str,
    script: str,
    delivery_status: str,
    provider: str,
    detail: str,
) -> Alert:
    """Persist and broadcast an alert row for a demo-mode USB Android GSM call."""
    alert = Alert(
        site_id=site_id,
        authority_id=None,
        risk_level=risk_level,
        risk_score=risk_score,
        channel="call",
        recipient=f"{recipient_name} ({to_number})",
        status=delivery_status,
        payload={
            "voice_script": script,
            "provider": provider,
            "provider_detail": detail,
            "demo_usb_call": True,
        },
    )
    saved = await repo.add_alert(alert)
    await ws_manager.broadcast(
        "alert",
        site_id,
        {
            "alert_id": saved.id,
            "channel": "call",
            "recipient": saved.recipient,
            "status": saved.status,
            "provider": provider,
            "detail": detail,
            "risk_level": saved.risk_level,
        },
    )
    return saved


@api_router_exhibition.get("/usb-phone/status")
async def usb_phone_status() -> dict:
    """Demo-only: return real ADB status of USB-connected Android phone."""
    _ensure_demo_mode()
    return await get_usb_phone_status()


@api_router_exhibition.post("/usb-phone/camera-bridge")
async def usb_phone_camera_bridge(body: UsbBridgeIn) -> dict:
    """Demo-only: bind `adb reverse tcp:8000` over USB and open `/satellite-cam` on the phone."""
    _ensure_demo_mode()
    try:
        return await setup_usb_camera_bridge(site_id=body.site_id, open_on_phone=body.open_on_phone)
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@api_router_exhibition.post("/usb-phone/auto-call")
async def usb_phone_auto_call_config(body: UsbAutoCallIn) -> dict:
    """Demo-only: toggle automatic USB GSM phone call when fire is confirmed on the demo site."""
    _ensure_demo_mode()
    try:
        return set_demo_auto_call_config(
            enabled=body.enabled,
            phone_number=body.phone_number,
            cooldown_sec=body.cooldown_sec,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@api_router_exhibition.post("/usb-phone/call")
async def usb_phone_place_call(body: UsbCallIn, repo: Repository = Depends(get_repo)) -> dict:
    """Demo-only: place a real GSM voice call over the USB-connected Android phone's SIM."""
    _ensure_demo_mode()
    site = await repo.get_site(body.site_id)
    if not site:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found")

    res = await place_usb_phone_call(body.to_number, body.script)
    saved = await record_usb_call_alert(
        repo=repo,
        site_id=site.id,
        risk_level=site.current_risk_level,
        risk_score=site.current_risk_score,
        to_number=body.to_number,
        recipient_name=body.recipient_name,
        script=body.script,
        delivery_status=res.status,
        provider=res.provider,
        detail=res.detail,
    )
    return {
        "alert_id": saved.id,
        "site_id": site.id,
        "recipient": saved.recipient,
        "status": saved.status,
        "provider": res.provider,
        "detail": res.detail,
    }


class DemoVoiceSpeakIn(BaseModel):
    script: str = Field(..., min_length=2, max_length=1500)
    voice_id: str = Field(default="af_sarah")
    speed: float = Field(default=1.02, ge=0.6, le=1.5)


class DemoVoiceAskIn(BaseModel):
    query: str = Field(..., min_length=1, max_length=600)
    site_id: str = Field(default="site-chitwan-kasara", min_length=2, max_length=100)
    voice_id: str = Field(default="af_sarah")
    speed: float = Field(default=1.02, ge=0.6, le=1.5)
    usb_call_number: Optional[str] = Field(default=None, max_length=32)


@api_router_exhibition.get("/voice/models")
async def get_demo_voice_models() -> dict:
    """Demo-only: list available Kokoro-82M neural voices for the Exhibition Voice Agent."""
    _ensure_demo_mode()
    return list_available_voices()


@api_router_exhibition.post("/voice/speak")
async def speak_demo_voice(body: DemoVoiceSpeakIn) -> Response:
    """Demo-only: synthesize arbitrary text with Kokoro-82M and return WAV bytes."""
    _ensure_demo_mode()
    wav_bytes = synthesize_preview_bytes(body.script, voice_id=body.voice_id, speed=body.speed)
    if not wav_bytes:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Kokoro voice model unavailable; check KOKORO_MODEL_PATH / KOKORO_VOICES_PATH",
        )
    return Response(content=wav_bytes, media_type="audio/wav")


@api_router_exhibition.get("/voice/audio/{clip_id}")
async def get_demo_voice_clip(clip_id: str) -> FileResponse:
    """Demo-only: serve synthesized Voice Agent WAV audio clip."""
    _ensure_demo_mode()
    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "", clip_id)
    if not safe_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid clip id")
    wav_path = Path(get_settings().CALL_AUDIO_DIR) / f"demo_agent_{safe_id}.wav"
    if not wav_path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Voice clip not found")
    return FileResponse(path=str(wav_path), media_type="audio/wav", filename=f"voice_agent_{safe_id}.wav")


@api_router_exhibition.post("/voice/ask")
async def ask_demo_voice_agent(body: DemoVoiceAskIn, repo: Repository = Depends(get_repo)) -> dict:
    """Demo-only interactive Voice Agent backed by live readings, USB phone status, & Kokoro TTS."""
    _ensure_demo_mode()
    readings = await get_exhibition_readings(site_id=body.site_id, repo=repo)
    usb_status = await get_usb_phone_status()

    q = body.query.strip()
    low = q.lower()
    cam = readings["camera"]
    therm = readings["thermometer"]
    smoke = readings["smoke_detector"]
    risk = readings["calculated_risk"]
    cam_pct = round(cam["confidence"] * 100) if cam["confidence"] is not None else None
    cam_phrase = f"{cam_pct} percent" if cam_pct is not None else "not yet captured"
    therm_phrase = (
        f"Temperature is {therm['temperature_c']} degrees Celsius and humidity is {therm['humidity_pct']} percent"
        if therm["temperature_c"] is not None
        else "Thermometer has no real reading"
    )
    smoke_phrase = (
        f"smoke ADC is {smoke['smoke_raw']}"
        if smoke["smoke_raw"] is not None
        else "smoke detector has no real reading"
    )

    action_taken = "status_report"
    call_result = None

    # Check if user asked to call a number
    if any(w in low for w in ("call", "dial", "ring", "phone officer", "alert officer")):
        digits_match = re.search(r"(\+?\d[\d\s-]{6,18}\d)", q)
        target_raw = digits_match.group(1) if digits_match else (body.usb_call_number or "")
        cleaned = clean_phone_number(target_raw)
        if not cleaned:
            action_taken = "call_needs_number"
            reply_text = (
                "No valid phone number was provided. Enter a mobile number in the Final Risk page or say, "
                "call 98XXXXXXXX."
            )
        else:
            script = (
                f"FireGuard Voice Agent alert for {readings['site_name']}. "
                f"Risk level is {risk['level']} at {risk['score']} out of 100. "
                f"Camera confidence is {cam_phrase}."
            )
            res = await place_usb_phone_call(cleaned, script)
            await record_usb_call_alert(
                repo=repo,
                site_id=readings["site_id"],
                risk_level=risk["level"],
                risk_score=risk["score"],
                to_number=cleaned,
                recipient_name="Demo Voice Agent Call",
                script=script,
                delivery_status=res.status,
                provider=res.provider,
                detail=res.detail,
            )
            call_result = {"status": res.status, "provider": res.provider, "detail": res.detail, "number": cleaned}
            if res.status == "sent":
                action_taken = "placed_usb_call"
                reply_text = f"Dialing {cleaned} now via your USB connected {usb_status.get('model') or 'Android phone'}. {script}"
            else:
                action_taken = "usb_call_failed"
                reply_text = f"Unable to complete the USB call to {cleaned}. {res.detail}"
    elif any(w in low for w in ("emergency", "brief", "dispatch", "announce", "siren")):
        action_taken = "emergency_briefing"
        reply_text = (
            f"Attention! FireGuard Voice Agent briefing for {readings['site_name']}. "
            f"Current combined risk is {risk['score']} out of 100, rated {risk['level']}. "
            f"Camera detection reports {cam['prediction'].replace('_', ' ')} ({cam_phrase}). "
            f"Decision status is {risk['consensus']['decision'].replace('_', ' ')}."
        )
    elif any(w in low for w in ("usb", "phone", "mobile", "battery", "adb")):
        action_taken = "usb_status"
        if usb_status["connected"]:
            bat = f"Battery is {usb_status['battery_level']} percent. " if usb_status["battery_level"] is not None else ""
            car = f"SIM carrier is {usb_status['carrier']}. " if usb_status.get("carrier") else ""
            bridge = "USB camera tunnel is active." if usb_status["camera_bridge_ready"] else "USB camera tunnel is on standby."
            reply_text = f"USB Android phone {usb_status['model']} is connected. {bat}{car}{bridge}"
        else:
            reply_text = f"No USB Android phone is connected right now. {usb_status['hint']}"
    elif any(w in low for w in ("camera", "vision", "yolo", "flame", "fire")):
        action_taken = "camera_status"
        reply_text = (
            f"Mobile camera AI reports {cam['prediction'].replace('_', ' ')} ({cam_phrase}) "
            f"with {cam['boxes_count']} detected bounding boxes."
        )
    else:
        reply_text = (
            f"Live FireGuard status for {readings['site_name']}: overall risk is {risk['score']} out of 100, "
            f"{risk['level']}. Camera reports {cam['prediction'].replace('_', ' ')} ({cam_phrase}). "
            f"{therm_phrase}, and {smoke_phrase}. Decision: {risk['consensus']['decision'].replace('_', ' ')}."
        )

    clip_id = uuid.uuid4().hex[:10]
    audio_dir = Path(get_settings().CALL_AUDIO_DIR)
    wav_path = audio_dir / f"demo_agent_{clip_id}.wav"
    synth = synthesize_to_file(reply_text, wav_path, voice_id=body.voice_id, speed=body.speed)
    audio_url = f"/api/v1/exhibition/voice/audio/{clip_id}" if synth else None
    try:
        clips = sorted(audio_dir.glob("demo_agent_*.wav"), key=lambda p: p.stat().st_mtime)
        for old_clip in clips[:-20]:
            old_clip.unlink(missing_ok=True)
    except Exception:
        pass

    return {
        "site_id": readings["site_id"],
        "query": q,
        "reply_text": reply_text,
        "action_taken": action_taken,
        "call_result": call_result,
        "voice_id": body.voice_id,
        "kokoro_ready": audio_url is not None,
        "audio_url": audio_url,
    }


@api_router_exhibition.post("/evaluate")
async def evaluate_two_stage_fusion(
    site_id: str = Query(default="site-chitwan-kasara"),
    temp_spike_c: float = Query(default=32.0),
    smoke_threshold: int = Query(default=300),
    allow_camera_only: bool = Query(default=False),
    usb_call_number: Optional[str] = Query(default=None),
    repo: Repository = Depends(get_repo),
) -> dict:
    """Two-stage science-exhibition verification (or mobile-only demo mode when allow_camera_only=true):
    Stage 1 (Satellite/Smartphone Vision): Recent camera detection >= 0.60 confidence (or confirmed).
    Stage 2 (Ground Arduino Sensors): Recent telemetry shows heat spike OR MQ-2 smoke spike OR strong wind.
    In Demo mode without Arduino (`allow_camera_only=true`), camera confirmation alone triggers alerts & optional USB call.
    """
    site = await repo.get_site(site_id)
    if not site:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found")

    recent_dets = await repo.get_recent_detections(site_id, minutes=5)
    latest_det = recent_dets[0] if recent_dets else None
    vision_positive = latest_det is not None and (latest_det.confidence >= 0.6 or bool(latest_det.confirmed))

    latest_tel = await repo.get_latest_telemetry(site_id, source="sensor", exclude_simulated=True)
    if latest_tel is not None:
        tel_ts_check = latest_tel.ts if latest_tel.ts.tzinfo else latest_tel.ts.replace(tzinfo=timezone.utc)
        if (datetime.now(timezone.utc) - tel_ts_check) > timedelta(minutes=60):
            latest_tel = None
    smoke_cache = await get_cache().get(f"smoke:{site_id}")
    smoke_raw = int(smoke_cache["smoke_raw"]) if smoke_cache and "smoke_raw" in smoke_cache else 0

    temp_c = latest_tel.temperature_c if latest_tel else 0.0
    wind_ms = latest_tel.wind_speed_ms if latest_tel else 0.0
    sensor_fresh = False
    if latest_tel is not None:
        ts = latest_tel.ts if latest_tel.ts.tzinfo else latest_tel.ts.replace(tzinfo=timezone.utc)
        sensor_fresh = (datetime.now(timezone.utc) - ts) <= timedelta(minutes=5)

    sensor_positive = sensor_fresh and (
        temp_c >= temp_spike_c or smoke_raw >= smoke_threshold or (wind_ms >= 6.0 and temp_c >= 29.0)
    )

    demo_mode = get_settings().DEMO_MODE
    confirmed = (vision_positive and sensor_positive) or (demo_mode and allow_camera_only and vision_positive)
    alerts_created = []
    if confirmed:
        site.current_risk_score = max(site.current_risk_score, 92.0)
        site.current_risk_level = "EXTREME"
        await repo.update_site(site)
        alerts = await AlertService(repo).evaluate_and_dispatch(
            site, "EXTREME", site.current_risk_score, confirmed_detection=True, force_bypass_cooldown=True
        )
        alerts_created = [
            {"id": a.id, "channel": a.channel, "recipient": a.recipient, "status": a.status} for a in alerts
        ]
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

        if demo_mode:
            target_num = (usb_call_number or "").strip()
            usb_res = None
            script = f"FireGuard Demo Alert! Fire detected at {site.name}."
            if target_num:
                usb_res = await place_usb_phone_call(target_num, script)
            else:
                usb_res = await maybe_auto_call_usb_for_demo(site.id, script)
                target_num = "Auto-Call"
            if usb_res is not None:
                usb_alert = await record_usb_call_alert(
                    repo=repo,
                    site_id=site.id,
                    risk_level=site.current_risk_level,
                    risk_score=site.current_risk_score,
                    to_number=target_num,
                    recipient_name="USB Mobile Alert",
                    script=script,
                    delivery_status=usb_res.status,
                    provider=usb_res.provider,
                    detail=usb_res.detail,
                )
                alerts_created.append(
                    {
                        "id": usb_alert.id,
                        "channel": usb_alert.channel,
                        "recipient": usb_alert.recipient,
                        "status": usb_alert.status,
                        "provider": usb_res.provider,
                        "detail": usb_res.detail,
                    }
                )

    return {
        "site_id": site_id,
        "stage1_vision": {
            "detected": vision_positive,
            "confidence": latest_det.confidence if latest_det else 0.0,
            "mock": latest_det.mock if latest_det else True,
        },
        "stage2_iot_sensors": {
            "confirmed": sensor_positive,
            "temperature_c": temp_c,
            "smoke_raw": smoke_raw,
            "wind_speed_ms": wind_ms,
            "sensor_fresh": sensor_fresh,
        },
        "decision": "CONFIRMED_FIRE_CALL_OFFICERS" if confirmed else "MONITORING_NOT_BOTH_CONFIRMED",
        "alerts_created": alerts_created,
    }


DASHBOARD_HTML = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>FireGuard Nexus — Science Exhibition Control Center</title>
<style>
  body { font-family: system-ui, sans-serif; background:#0f172a; color:#f1f5f9; margin:0; padding:20px; }
  h1 { margin:0 0 6px; color:#f97316; }
  .sub { color:#94a3b8; margin-bottom:18px; }
  .grid { display:grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap:16px; }
  .card { background:#1e293b; border:1px solid #334155; border-radius:12px; padding:16px; }
  .metric { font-size:28px; font-weight:700; margin:6px 0; }
  .badge { display:inline-block; padding:4px 10px; border-radius:999px; font-size:12px; font-weight:700; }
  .ok { background:#14532d; color:#86efac; }
  .warn { background:#7c2d12; color:#fdba74; }
  .danger { background:#7f1d1d; color:#fca5a5; }
  button { background:#ea580c; color:#fff; border:none; border-radius:8px; padding:10px 14px; font-weight:600; cursor:pointer; margin:4px 4px 0 0; }
  button.sec { background:#334155; }
  pre { background:#020617; padding:10px; border-radius:8px; max-height:200px; overflow:auto; font-size:12px; }
  a { color:#38bdf8; }
</style>
</head>
<body>
  <h1>FireGuard Nexus — Live Exhibition Control Center</h1>
  <div class="sub">
    Target Site: <b>site-chitwan-kasara</b> |
    Open <a href="/satellite-cam" target="_blank">/satellite-cam</a> on your overhead Smartphone |
    <a href="/docs" target="_blank">API Docs</a>
  </div>
  <div class="grid">
    <div class="card">
      <h3>Stage 1: Overhead Phone ("Satellite") AI</h3>
      <div id="visionStatus" class="badge ok">WAITING FOR FRAME</div>
      <div class="metric" id="visionConf">--</div>
      <div id="visionNote" style="color:#94a3b8;font-size:13px;">Stream from /satellite-cam or upload candle frame</div>
    </div>
    <div class="card">
      <h3>Stage 2: Ground Arduino IoT Sensors</h3>
      <div id="sensorStatus" class="badge ok">LISTENING</div>
      <div class="metric" id="sensorRead">Temp: -- °C | Smoke: --</div>
      <div id="sensorSub" style="color:#94a3b8;font-size:13px;">Humidity: --% | Wind: -- m/s</div>
    </div>
    <div class="card">
      <h3>Stage 3: Fusion Risk & Officer Dispatch</h3>
      <div id="riskBadge" class="badge ok">LOW</div>
      <div class="metric" id="riskScore">-- / 100</div>
      <button onclick="evaluateFusion()">Run 2-Stage Fusion Check</button>
      <button class="sec" onclick="triggerDemo('fire_detected')">Demo Fire</button>
      <button class="sec" onclick="triggerDemo('reset')">Reset</button>
    </div>
  </div>
  <div class="card" style="margin-top:16px;">
    <h3>Live Event & Officer Call Log (Browser speaks alerts aloud for judges)</h3>
    <pre id="log"></pre>
  </div>
<script>
const logEl = document.getElementById('log');
function addLog(msg) {
  logEl.textContent = `[${new Date().toLocaleTimeString()}] ${msg}\n` + logEl.textContent;
}
function speakAlert(text) {
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  }
}
const proto = location.protocol === 'https:' ? 'wss' : 'ws';
const ws = new WebSocket(`${proto}://${location.host}/api/v1/ws/live`);
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.type === 'telemetry' && msg.site_id === 'site-chitwan-kasara') {
    const d = msg.data;
    document.getElementById('sensorRead').textContent = `Temp: ${d.temperature_c} °C | Smoke: ${d.smoke_raw ?? '--'}`;
    document.getElementById('sensorSub').textContent = `Humidity: ${d.humidity_pct}% | Wind: ${d.wind_speed_ms} m/s`;
    const hot = d.temperature_c >= 32 || (d.smoke_raw && d.smoke_raw >= 300);
    const b = document.getElementById('sensorStatus');
    b.textContent = hot ? 'SPIKE DETECTED' : 'NORMAL';
    b.className = 'badge ' + (hot ? 'danger' : 'ok');
    addLog(`Sensor (${msg.site_id}): T=${d.temperature_c}C Smoke=${d.smoke_raw ?? 'n/a'}`);
  }
  if (msg.type === 'detection') {
    const d = msg.data;
    document.getElementById('visionConf').textContent = `Conf: ${(d.confidence*100).toFixed(0)}%`;
    const b = document.getElementById('visionStatus');
    b.textContent = d.confirmed ? 'FIRE CONFIRMED' : (d.confidence >= 0.6 ? 'CANDIDATE FRAME' : 'CLEAR');
    b.className = 'badge ' + (d.confirmed ? 'danger' : (d.confidence >= 0.6 ? 'warn' : 'ok'));
    addLog(`Vision: conf=${d.confidence} confirmed=${d.confirmed} mock=${d.mock}`);
  }
  if (msg.type === 'risk_update' && msg.site_id === 'site-chitwan-kasara') {
    document.getElementById('riskScore').textContent = `${msg.data.score} / 100`;
    const b = document.getElementById('riskBadge');
    b.textContent = msg.data.level;
    b.className = 'badge ' + (msg.data.score >= 70 ? 'danger' : (msg.data.score >= 50 ? 'warn' : 'ok'));
  }
  if (msg.type === 'alert') {
    const txt = `Emergency! ${msg.data.risk_level} fire alert! Calling ${msg.data.recipient}`;
    addLog(`ALERT [${msg.data.channel}] -> ${msg.data.recipient} (${msg.data.status})`);
    speakAlert(txt);
  }
};
async function evaluateFusion() {
  const r = await fetch('/api/v1/exhibition/evaluate?site_id=site-chitwan-kasara', {method:'POST'});
  const j = await r.json();
  addLog('2-Stage Fusion: ' + j.decision + ' | alerts=' + j.alerts_created.length);
  if (j.alerts_created.length) speakAlert('Confirmed forest fire! Calling nearest forest officer.');
}
async function triggerDemo(scenario) {
  const r = await fetch('/api/v1/demo/scenario', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({site_id:'site-chitwan-kasara', scenario})
  });
  const j = await r.json();
  addLog(`Demo ${scenario}: score=${j.risk.score} (${j.risk.level})`);
}
</script>
</body>
</html>
"""

SATELLITE_CAM_HTML = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>FireGuard USB Mobile Satellite Camera</title>
<style>
  body { font-family: system-ui, sans-serif; background:#020617; color:#f8fafc; margin:0; padding:16px; text-align:center; }
  .cam-wrap { position:relative; width:100%; max-width:440px; min-height:240px; margin:0 auto; border-radius:12px; overflow:hidden; border:2px solid #334155; background:#000; }
  .cam-wrap.fire-border { border-color:#ef4444; box-shadow:0 0 24px rgba(239,68,68,0.45); }
  video { display:block; width:100%; min-height:240px; height:auto; object-fit:cover; background:#000; }
  #overlay { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; }
  button { background:#ea580c; color:#fff; border:none; border-radius:10px; padding:12px 18px; font-size:15px; font-weight:700; margin:8px 4px; cursor:pointer; }
  button.sec { background:#334155; }
  #status { margin-top:10px; font-size:14px; color:#cbd5e1; }
  .fire { color:#f87171 !important; font-weight:700; }
</style>
</head>
<body>
  <h2>FireGuard USB Phone Camera</h2>
  <div id="camWrap" class="cam-wrap">
    <video id="vid" autoplay playsinline muted></video>
    <canvas id="overlay"></canvas>
  </div>
  <button id="toggleBtn" onclick="toggleCam()">Start Satellite Feed</button>
  <button class="sec" onclick="flipCam()">Flip Camera</button>
  <div id="status">Tap Start to stream camera frames every 2s to Laptop YOLOv8 AI over USB.</div>
  <canvas id="cvs" width="480" height="360" style="display:none;"></canvas>
<script>
const params = new URLSearchParams(location.search);
const siteId = params.get('site_id') || 'site-chitwan-kasara';
let facing = 'environment';
let timer = null;
let activeStream = null;
let inFlight = false;
let framesSent = 0;
let wasStreaming = false;

function clearOverlay() {
  const ov = document.getElementById('overlay');
  const ctx = ov.getContext('2d');
  ctx.clearRect(0, 0, ov.width, ov.height);
  document.getElementById('camWrap').classList.remove('fire-border');
}

function drawDetections(boxes, fw, fh, confirmed, isRealFire) {
  const v = document.getElementById('vid');
  const ov = document.getElementById('overlay');
  const wrap = document.getElementById('camWrap');
  const rect = v.getBoundingClientRect();
  ov.width = Math.max(1, Math.round(rect.width || 440));
  ov.height = Math.max(1, Math.round(rect.height || 330));
  const ctx = ov.getContext('2d');
  ctx.clearRect(0, 0, ov.width, ov.height);

  const srcW = fw || 480;
  const srcH = fh || 360;
  const sx = ov.width / srcW;
  const sy = ov.height / srcH;

  let anyHot = false;
  (boxes || []).forEach((b) => {
    const x1 = b.x1 * sx;
    const y1 = b.y1 * sy;
    const bw = Math.max(8, (b.x2 - b.x1) * sx);
    const bh = Math.max(8, (b.y2 - b.y1) * sy);
    const conf = Number(b.confidence || 0);
    const hot = confirmed || isRealFire || conf >= 0.45;
    if (hot) anyHot = true;
    const stroke = hot ? '#ef4444' : '#f59e0b';

    ctx.fillStyle = hot ? 'rgba(239,68,68,0.18)' : 'rgba(245,158,11,0.14)';
    ctx.fillRect(x1, y1, bw, bh);

    ctx.lineWidth = 3;
    ctx.strokeStyle = stroke;
    ctx.strokeRect(x1, y1, bw, bh);

    // Bright corner brackets
    const cl = Math.max(8, Math.min(20, Math.min(bw, bh) * 0.28));
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x1, y1 + cl); ctx.lineTo(x1, y1); ctx.lineTo(x1 + cl, y1);
    ctx.moveTo(x1 + bw - cl, y1); ctx.lineTo(x1 + bw, y1); ctx.lineTo(x1 + bw, y1 + cl);
    ctx.moveTo(x1, y1 + bh - cl); ctx.lineTo(x1, y1 + bh); ctx.lineTo(x1 + cl, y1 + bh);
    ctx.moveTo(x1 + bw - cl, y1 + bh); ctx.lineTo(x1 + bw, y1 + bh); ctx.lineTo(x1 + bw, y1 + bh - cl);
    ctx.stroke();

    const lbl = `${String(b.label || 'FIRE').toUpperCase()} ${(conf * 100).toFixed(0)}%`;
    ctx.font = 'bold 13px system-ui, sans-serif';
    const tw = ctx.measureText(lbl).width + 12;
    const ty = y1 > 24 ? y1 - 22 : y1 + 4;
    ctx.fillStyle = stroke;
    ctx.fillRect(x1, ty, tw, 20);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(lbl, x1 + 6, ty + 14);
  });
  wrap.classList.toggle('fire-border', anyHot);
}

async function resetServerCamera() {
  try {
    await fetch(`/api/v1/exhibition/camera/reset?site_id=${encodeURIComponent(siteId)}`, {
      method: 'POST',
      keepalive: true,
    });
  } catch (_) {}
}

function stopCam(resetServer = false) {
  if (timer) { clearInterval(timer); timer = null; }
  inFlight = false;
  if (activeStream) { activeStream.getTracks().forEach(t => t.stop()); activeStream = null; }
  const vid = document.getElementById('vid');
  if (vid) vid.srcObject = null;
  clearOverlay();
  document.getElementById('toggleBtn').textContent = 'Start Satellite Feed';
  if (resetServer && wasStreaming) {
    wasStreaming = false;
    resetServerCamera();
    document.getElementById('status').textContent = 'Camera stopped & detection reset.';
  } else {
    document.getElementById('status').textContent = 'Camera stopped.';
  }
  document.getElementById('status').className = '';
}

async function openCameraStream(mode) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('Camera API requires localhost or HTTPS in mobile browser.');
  }
  const constraintsList = [
    { video: { facingMode: { ideal: mode }, width: { ideal: 640 }, height: { ideal: 480 } }, audio: false },
    { video: { facingMode: mode }, audio: false },
    { video: true, audio: false },
  ];
  let lastErr = null;
  for (const c of constraintsList) {
    try {
      return await navigator.mediaDevices.getUserMedia(c);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Unable to access camera');
}

async function startCam() {
  stopCam();
  try {
    activeStream = await openCameraStream(facing);
    const vid = document.getElementById('vid');
    vid.srcObject = activeStream;
    vid.onloadedmetadata = () => {
      vid.play().catch(() => {});
    };
    await vid.play().catch(() => {});
    framesSent = 0;
    wasStreaming = true;
    document.getElementById('toggleBtn').textContent = 'Stop Feed';
    document.getElementById('status').textContent = `Streaming (${facing}) to ${siteId}...`;
    timer = setInterval(captureAndSend, 2000);
    setTimeout(captureAndSend, 350);
  } catch (err) {
    document.getElementById('status').textContent = 'Camera error: ' + (err.message || err);
  }
}

function toggleCam() {
  if (timer) stopCam(true);
  else startCam();
}

window.addEventListener('pagehide', () => {
  if (timer || wasStreaming) {
    wasStreaming = false;
    if (navigator.sendBeacon) {
      navigator.sendBeacon(`/api/v1/exhibition/camera/reset?site_id=${encodeURIComponent(siteId)}`);
    } else {
      resetServerCamera();
    }
  }
});

function flipCam() {
  facing = facing === 'environment' ? 'user' : 'environment';
  if (timer) startCam();
}

async function captureAndSend() {
  if (inFlight) return;
  const v = document.getElementById('vid');
  if (!v || !v.videoWidth || !v.videoHeight) return;
  inFlight = true;
  const c = document.getElementById('cvs');
  c.width = 480;
  c.height = Math.max(240, Math.round((480 * v.videoHeight) / v.videoWidth));
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  c.toBlob(async (blob) => {
    if (!blob) { inFlight = false; return; }
    const fd = new FormData();
    fd.append('site_id', siteId);
    fd.append('camera_id', 'usb-mobile-camera');
    fd.append('file', blob, 'usb-cam.jpg');
    try {
      const r = await fetch('/api/v1/detect', {method:'POST', body: fd});
      if (!r.ok) {
        const msg = await r.text();
        document.getElementById('status').textContent = `Server ${r.status}: ${msg.slice(0, 80)}`;
        return;
      }
      const j = await r.json();
      framesSent += 1;
      drawDetections(j.boxes || [], j.frame_width || c.width, j.frame_height || c.height, j.confirmed, j.is_real_fire);
      const el = document.getElementById('status');
      const pct = ((j.confidence || 0) * 100).toFixed(1);
      el.textContent = `#${framesSent} ${j.prediction || 'SCANNED'} | ${pct}% | confirmed=${j.confirmed} | ${j.provider || 'ai'}`;
      el.className = j.confirmed || j.is_real_fire ? 'fire' : '';
    } catch (e) {
      document.getElementById('status').textContent = 'Upload failed: ' + (e.message || e);
    } finally {
      inFlight = false;
    }
  }, 'image/jpeg', 0.8);
}
</script>
</body>
</html>
"""


@ui_router.get("/", response_class=HTMLResponse, include_in_schema=False)
async def exhibition_dashboard() -> str:
    return DASHBOARD_HTML


@ui_router.get("/satellite-cam", response_class=HTMLResponse, include_in_schema=False)
async def satellite_cam_page() -> str:
    return SATELLITE_CAM_HTML
