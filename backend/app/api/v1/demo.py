"""Demo scenario controller (POST /demo/scenario) for live exhibition driving."""

from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, status

from app.api.deps import get_repo
from app.db.models import Detection, RiskSnapshot, Telemetry
from app.db.repository import Repository
from app.schemas.api import DemoScenarioIn
from app.services.alerts import AlertService
from app.services.risk import RiskInput, get_risk_model
from app.services.websocket import ws_manager

router = APIRouter(prefix="/demo", tags=["demo"])


@router.post("/scenario")
async def trigger_demo_scenario(body: DemoScenarioIn, repo: Repository = Depends(get_repo)) -> dict:
    site = await repo.get_site(body.site_id)
    if not site:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found")

    now = datetime.now(timezone.utc)
    confirmed_det = False

    if body.scenario in ("normal", "reset"):
        temp, hum, wind, days_rain, soil = 22.0, 68.0, 2.0, 1.0, 0.32
        site.last_alert_level = None
        site.last_alert_at = None
    elif body.scenario == "dry_wind":
        temp, hum, wind, days_rain, soil = 36.5, 22.0, 9.5, 9.0, 0.10
    elif body.scenario == "fire_detected":
        temp, hum, wind, days_rain, soil = 39.0, 18.0, 11.0, 10.0, 0.08
        confirmed_det = True
    else:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported scenario")

    # Record simulated telemetry
    await repo.add_telemetry(
        Telemetry(
            site_id=site.id,
            device_id=f"demo-{site.id}",
            ts=now,
            source="sensor",
            simulated=True,
            temperature_c=temp,
            humidity_pct=hum,
            wind_speed_ms=wind,
            wind_dir_deg=235.0,
            precip_7d_mm=0.0 if body.scenario != "normal" else 18.0,
            soil_moisture=soil,
            lat=site.lat,
            lon=site.lon,
        )
    )

    if confirmed_det:
        det = await repo.add_detection(
            Detection(
                site_id=site.id,
                camera_id="demo-cam-01",
                confidence=0.91,
                boxes=[{"label": "fire_demo", "confidence": 0.91, "x1": 120, "y1": 90, "x2": 340, "y2": 280}],
                annotated_image_path=None,
                mock=True,
                confirmed=True,
            )
        )
        await ws_manager.broadcast(
            "detection",
            site.id,
            {"detection_id": det.id, "confidence": 0.91, "confirmed": True, "mock": True, "simulated": True},
        )

    pred = get_risk_model().predict(
        RiskInput(
            temperature_c=temp,
            humidity_pct=hum,
            wind_speed_ms=wind,
            days_since_rain=days_rain,
            soil_moisture=soil,
            slope_deg=site.slope_deg,
            month=4,  # Peak Nepal fire season for demo clarity
            confirmed_detection_15m=confirmed_det,
            is_real_fire=confirmed_det,
        )
    )

    site.current_risk_score = pred.score
    site.current_risk_level = pred.level
    site.current_source = "sensor"
    await repo.update_site(site)

    factors_dicts = [{"name": f.name, "value": f.value, "contribution": f.contribution} for f in pred.factors]
    await repo.add_risk_snapshot(
        RiskSnapshot(
            site_id=site.id,
            score=pred.score,
            level=pred.level,
            factors=factors_dicts,
            source="sensor",
            model=pred.model,
        )
    )

    await ws_manager.broadcast(
        "telemetry",
        site.id,
        {"temperature_c": temp, "humidity_pct": hum, "wind_speed_ms": wind, "simulated": True, "source": "sensor"},
    )
    await ws_manager.broadcast(
        "risk_update",
        site.id,
        {"score": pred.score, "level": pred.level, "source": "sensor", "model": pred.model, "simulated": True},
    )

    alerts = []
    if body.scenario in ("dry_wind", "fire_detected"):
        alerts = await AlertService(repo).evaluate_and_dispatch(
            site,
            pred.level,
            pred.score,
            confirmed_detection=confirmed_det,
            force_bypass_cooldown=(body.scenario == "fire_detected"),
        )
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
        "site_id": site.id,
        "scenario": body.scenario,
        "simulated": True,
        "risk": {"score": pred.score, "level": pred.level, "model": pred.model, "factors": factors_dicts},
        "alerts_created": [
            {"id": a.id, "channel": a.channel, "recipient": a.recipient, "status": a.status} for a in alerts
        ],
    }
