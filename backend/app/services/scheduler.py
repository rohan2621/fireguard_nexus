"""Background scheduler: 10-min bounded-concurrency online refresh + 5-sec simulated device ticker."""

import asyncio
import random
from datetime import datetime, timedelta, timezone
from typing import Optional
from apscheduler.schedulers.asyncio import AsyncIOScheduler

from app.config import get_settings
from app.db.models import RiskSnapshot, Telemetry
from app.db.repository import SQLAlchemyRepository
from app.db.session import AsyncSessionLocal
from app.logging_config import get_logger
from app.schemas.api import TelemetryIn
from app.services.alerts import AlertService
from app.services.ingestion import HttpIngestionAdapter
from app.services.online_data import NasaFirmsClient, OpenMeteoClient
from app.services.risk import RiskInput, get_risk_model
from app.services.websocket import ws_manager

logger = get_logger(__name__)

_scheduler: Optional[AsyncIOScheduler] = None


async def refresh_all_sites_online() -> None:
    """Refresh Open-Meteo & FIRMS for all sites with bounded concurrency; apply hybrid 5-min fallback."""
    settings = get_settings()
    weather_client = OpenMeteoClient()
    firms_client = NasaFirmsClient()
    risk_model = get_risk_model()
    sem = asyncio.Semaphore(settings.ONLINE_CONCURRENCY)

    async with AsyncSessionLocal() as session:
        repo = SQLAlchemyRepository(session)
        sites = await repo.list_sites()

    # Fetch FIRMS once for all of Nepal to avoid 30 redundant calls
    all_hotspots = await firms_client.fetch_hotspots_bbox(80.0, 26.3, 88.2, 30.5)

    async def process_site(site_id: str) -> None:
        async with sem:
            async with AsyncSessionLocal() as session:
                repo = SQLAlchemyRepository(session)
                site = await repo.get_site(site_id)
                if not site:
                    return

                latest_sensor = await repo.get_latest_telemetry(site.id, source="sensor")
                now = datetime.now(timezone.utc)
                sensor_fresh = False
                if latest_sensor is not None:
                    ts = latest_sensor.ts
                    if ts.tzinfo is None:
                        ts = ts.replace(tzinfo=timezone.utc)
                    sensor_fresh = (now - ts) <= timedelta(minutes=settings.HYBRID_STALE_MINUTES)

                # In sensor mode: only use sensor telemetry if available
                if site.data_mode == "sensor" and latest_sensor is not None:
                    effective_source = "sensor" if sensor_fresh else "stale"
                    temp = latest_sensor.temperature_c
                    hum = latest_sensor.humidity_pct
                    wind = latest_sensor.wind_speed_ms
                    online = await weather_client.fetch_site_weather(site.id, site.lat, site.lon)
                # In hybrid mode with fresh sensor (< 5 min): keep sensor
                elif site.data_mode == "hybrid" and sensor_fresh and latest_sensor is not None:
                    effective_source = "sensor"
                    temp = latest_sensor.temperature_c
                    hum = latest_sensor.humidity_pct
                    wind = latest_sensor.wind_speed_ms
                    online = await weather_client.fetch_site_weather(site.id, site.lat, site.lon)
                # Otherwise (satellite mode, or hybrid fallback after 5 min): use online data
                else:
                    online = await weather_client.fetch_site_weather(site.id, site.lat, site.lon)
                    effective_source = online.get("source", "online")
                    temp = float(online["temperature_c"])
                    hum = float(online["humidity_pct"])
                    wind = float(online["wind_speed_ms"])

                    await repo.add_telemetry(
                        Telemetry(
                            site_id=site.id,
                            device_id=None,
                            ts=now,
                            source=effective_source,
                            simulated=False,
                            temperature_c=temp,
                            humidity_pct=hum,
                            wind_speed_ms=wind,
                            wind_dir_deg=online.get("wind_dir_deg"),
                            precip_7d_mm=online.get("precip_7d_mm"),
                            soil_moisture=online.get("soil_moisture"),
                            lat=site.lat,
                            lon=site.lon,
                        )
                    )

                nearby_hotspots = await firms_client.hotspots_near_site(
                    site.lat, site.lon, radius_km=10.0, all_hotspots=all_hotspots
                )
                min_dist = min((h["distance_km"] for h in nearby_hotspots), default=None)
                recent_dets = await repo.get_recent_detections(site.id, minutes=15)
                confirmed_det = any(d.confirmed for d in recent_dets)

                pred = risk_model.predict(
                    RiskInput(
                        temperature_c=temp,
                        humidity_pct=hum,
                        wind_speed_ms=wind,
                        days_since_rain=float(online.get("days_since_rain", 5.0)),
                        soil_moisture=float(online.get("soil_moisture", 0.22)),
                        slope_deg=site.slope_deg,
                        firms_hotspots_10km=len(nearby_hotspots),
                        min_hotspot_distance_km=min_dist,
                        confirmed_detection_15m=confirmed_det,
                        is_real_fire=confirmed_det,
                    )
                )

                site.current_risk_score = pred.score
                site.current_risk_level = pred.level
                site.current_source = effective_source
                await repo.update_site(site)

                factors_dicts = [{"name": f.name, "value": f.value, "contribution": f.contribution} for f in pred.factors]
                await repo.add_risk_snapshot(
                    RiskSnapshot(
                        site_id=site.id,
                        score=pred.score,
                        level=pred.level,
                        factors=factors_dicts,
                        source=effective_source,
                        model=pred.model,
                    )
                )

                await ws_manager.broadcast(
                    "risk_update",
                    site.id,
                    {"score": pred.score, "level": pred.level, "source": effective_source, "model": pred.model},
                )

                alert_svc = AlertService(repo)
                await alert_svc.evaluate_and_dispatch(site, pred.level, pred.score, confirmed_detection=confirmed_det)

    await asyncio.gather(*(process_site(s.id) for s in sites), return_exceptions=True)
    logger.info("Scheduled online refresh complete", extra={"extra_data": {"sites_refreshed": len(sites)}})


async def simulate_demo_devices() -> None:
    """When DEMO_MODE=true, post realistic telemetry for the 10 simulated devices every 5s."""
    settings = get_settings()
    if not settings.DEMO_MODE:
        return
    async with AsyncSessionLocal() as session:
        repo = SQLAlchemyRepository(session)
        devices = await repo.list_devices()
        sim_devices = [d for d in devices if d.simulated]
        if not sim_devices:
            return
        # Update 2 simulated devices per 5s tick in round-robin to keep DB light and WS lively
        idx = int(datetime.now(timezone.utc).timestamp() // settings.DEMO_SIM_INTERVAL_SECONDS) % len(sim_devices)
        chosen = [sim_devices[idx], sim_devices[(idx + 1) % len(sim_devices)]]
        adapter = HttpIngestionAdapter(repo)
        for dev in chosen:
            payload = TelemetryIn(
                device_id=dev.id,
                temperature_c=round(random.uniform(22.0, 29.0), 1),
                humidity_pct=round(random.uniform(45.0, 68.0), 1),
                wind_speed_ms=round(random.uniform(1.5, 4.5), 1),
                wind_dir_deg=round(random.uniform(180.0, 270.0), 1),
                battery_pct=round(max(20.0, (dev.battery_pct or 90.0) - 0.01), 2),
            )
            try:
                await adapter.ingest(payload, settings.DEVICE_API_KEY)
            except Exception as exc:
                logger.warning("Demo device tick failed", extra={"extra_data": {"device_id": dev.id, "error": str(exc)}})


def start_scheduler() -> None:
    global _scheduler
    if _scheduler is not None:
        return
    settings = get_settings()
    _scheduler = AsyncIOScheduler()
    _scheduler.add_job(
        refresh_all_sites_online,
        "interval",
        minutes=settings.ONLINE_REFRESH_MINUTES,
        id="online_refresh",
        replace_existing=True,
    )
    if settings.DEMO_MODE:
        _scheduler.add_job(
            simulate_demo_devices,
            "interval",
            seconds=settings.DEMO_SIM_INTERVAL_SECONDS,
            id="demo_sim",
            replace_existing=True,
        )
    _scheduler.start()
    logger.info("APScheduler started", extra={"extra_data": {"demo_mode": settings.DEMO_MODE}})


def stop_scheduler() -> None:
    global _scheduler
    if _scheduler is not None:
        _scheduler.shutdown(wait=False)
        _scheduler = None
