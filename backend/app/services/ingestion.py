"""Ingestion adapters (HTTP implemented, MQTT feature-flagged, LoRa documented seam)."""

from abc import ABC, abstractmethod
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from app.config import get_settings
from app.db.models import Device, RiskSnapshot, Telemetry
from app.db.repository import Repository
from app.logging_config import get_logger
from app.schemas.api import TelemetryIn
from app.services.alerts import AlertService
from app.services.cache import get_cache
from app.services.online_data import NasaFirmsClient, OpenMeteoClient
from app.services.risk import RiskInput, get_risk_model
from app.services.websocket import ws_manager

logger = get_logger(__name__)


class IngestionAdapter(ABC):
    """Seam for telemetry ingestion transports (HTTP, MQTT, LoRa gateway)."""

    @abstractmethod
    async def ingest(self, payload: TelemetryIn, device_key: str) -> Dict[str, Any]: ...


class HttpIngestionAdapter(IngestionAdapter):
    """Validates device key, stores telemetry, updates risk, triggers alerts & WebSocket events."""

    def __init__(self, repo: Repository) -> None:
        self.repo = repo
        self.settings = get_settings()
        self.weather_client = OpenMeteoClient()
        self.firms_client = NasaFirmsClient()
        self.risk_model = get_risk_model()

    async def ingest(self, payload: TelemetryIn, device_key: str) -> Dict[str, Any]:
        device: Optional[Device] = await self.repo.get_device(payload.device_id)
        if not device:
            raise ValueError(f"Unknown device_id: {payload.device_id}")

        expected_key = device.api_key or self.settings.DEVICE_API_KEY
        if device_key != expected_key and device_key != self.settings.DEVICE_API_KEY:
            raise PermissionError("Invalid X-Device-Key")

        site = await self.repo.get_site(device.site_id)
        if not site:
            raise ValueError(f"Device {device.id} linked to missing site {device.site_id}")

        now = datetime.now(timezone.utc)
        ts = payload.ts or now
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)

        # Update device heartbeat
        device.last_seen_at = now
        if payload.battery_pct is not None:
            device.battery_pct = payload.battery_pct
        if payload.lat is not None and payload.lon is not None:
            device.lat = payload.lat
            device.lon = payload.lon

        # Fetch contextual online fields (rain/soil) without blocking on failure
        online = await self.weather_client.fetch_site_weather(site.id, site.lat, site.lon)

        row = Telemetry(
            site_id=site.id,
            device_id=device.id,
            ts=ts,
            source="sensor",
            simulated=device.simulated,
            temperature_c=payload.temperature_c,
            humidity_pct=payload.humidity_pct,
            wind_speed_ms=payload.wind_speed_ms,
            wind_dir_deg=payload.wind_dir_deg,
            precip_7d_mm=online.get("precip_7d_mm"),
            soil_moisture=online.get("soil_moisture"),
            battery_pct=payload.battery_pct,
            lat=payload.lat or site.lat,
            lon=payload.lon or site.lon,
        )
        saved_tel = await self.repo.add_telemetry(row)
        if payload.smoke_raw is not None:
            await get_cache().set(
                f"smoke:{site.id}",
                {"smoke_raw": payload.smoke_raw, "ts": ts.isoformat(), "device_id": device.id},
                ttl_seconds=600,
            )

        # If site is in "satellite" mode, weather comes from online source; otherwise sensor
        effective_source = "online" if site.data_mode == "satellite" else "sensor"
        temp = online["temperature_c"] if effective_source == "online" else payload.temperature_c
        hum = online["humidity_pct"] if effective_source == "online" else payload.humidity_pct
        wind = online["wind_speed_ms"] if effective_source == "online" else payload.wind_speed_ms

        nearby_hotspots = await self.firms_client.hotspots_near_site(site.lat, site.lon, radius_km=10.0)
        min_dist = min((h["distance_km"] for h in nearby_hotspots), default=None)
        recent_dets = await self.repo.get_recent_detections(site.id, minutes=15)
        confirmed_det = any(d.confirmed for d in recent_dets)

        pred = self.risk_model.predict(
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
        await self.repo.update_site(site)

        factors_dicts = [{"name": f.name, "value": f.value, "contribution": f.contribution} for f in pred.factors]
        await self.repo.add_risk_snapshot(
            RiskSnapshot(
                site_id=site.id,
                score=pred.score,
                level=pred.level,
                factors=factors_dicts,
                source=effective_source,
                model=pred.model,
            )
        )

        # Broadcast WebSocket events
        await ws_manager.broadcast(
            "telemetry",
            site.id,
            {
                "device_id": device.id,
                "simulated": device.simulated,
                "temperature_c": payload.temperature_c,
                "humidity_pct": payload.humidity_pct,
                "wind_speed_ms": payload.wind_speed_ms,
                "smoke_raw": payload.smoke_raw,
                "source": "sensor",
            },
        )
        await ws_manager.broadcast(
            "risk_update",
            site.id,
            {"score": pred.score, "level": pred.level, "source": effective_source, "model": pred.model},
        )

        alert_svc = AlertService(self.repo)
        alerts = await alert_svc.evaluate_and_dispatch(site, pred.level, pred.score, confirmed_detection=confirmed_det)
        for a in alerts:
            await ws_manager.broadcast(
                "alert",
                site.id,
                {"alert_id": a.id, "channel": a.channel, "recipient": a.recipient, "status": a.status, "risk_level": a.risk_level},
            )

        return {
            "telemetry_id": saved_tel.id,
            "site_id": site.id,
            "simulated": device.simulated,
            "risk": {"score": pred.score, "level": pred.level, "source": effective_source, "model": pred.model},
            "alerts_triggered": len(alerts),
        }


class MqttIngestionAdapter(IngestionAdapter):
    """Feature-flagged MQTT ingestion adapter (activated when MQTT_ENABLED=true)."""

    def __init__(self, http_delegate: HttpIngestionAdapter) -> None:
        self.delegate = http_delegate
        self.settings = get_settings()

    async def ingest(self, payload: TelemetryIn, device_key: str) -> Dict[str, Any]:
        if not self.settings.MQTT_ENABLED:
            raise RuntimeError("MQTT ingestion is disabled (set MQTT_ENABLED=true)")
        return await self.delegate.ingest(payload, device_key)


class LoraGatewayAdapter(IngestionAdapter):
    """FUTURE SEAM: LoRaWAN / ChirpStack / TTN gateway webhook adapter for off-grid forest nodes.

    See docs/ROADMAP.md Section B for payload decoding and integration steps.
    """

    async def ingest(self, payload: TelemetryIn, device_key: str) -> Dict[str, Any]:
        raise NotImplementedError("LoraGatewayAdapter is a future seam; see docs/ROADMAP.md Section B.")
