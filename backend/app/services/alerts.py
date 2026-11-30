"""Alerting pipeline: nearest-2 authority lookup, bilingual EN+NE messages, all-aspects auto-call gate, & Kokoro TTS."""

import asyncio
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from app.config import get_settings
from app.db.models import Alert, Site
from app.db.repository import Repository
from app.logging_config import get_logger
from app.services.cache import get_cache
from app.services.notifications import NotificationProvider, get_notification_provider
from app.services.risk import LEVEL_RANK
from app.services.voice_tts import synthesize_call_audio

logger = get_logger(__name__)

# Hysteresis threshold: once alerted, score must drop below 60.0 to clear escalation state
DEESCALATION_HYSTERESIS_SCORE = 60.0


def evaluate_call_consensus(
    risk_level: str,
    risk_score: float,
    confirmed_detection: bool,
    hotspots_count: int,
    temperature_c: Optional[float],
    humidity_pct: Optional[float],
    wind_speed_ms: Optional[float],
    smoke_raw: Optional[int] = None,
) -> Dict[str, Any]:
    """Automatic voice call gate: ONLY returns all_positive=True when EXTREME + every aspect agrees."""
    risk_extreme = risk_level == "EXTREME" and risk_score >= 85.0
    satellite_or_vision_positive = bool(confirmed_detection or hotspots_count > 0)
    humidity_dry = humidity_pct is not None and humidity_pct <= 45.0
    temperature_high = temperature_c is not None and temperature_c >= 29.0
    wind_active = wind_speed_ms is not None and wind_speed_ms >= 3.0
    smoke_ok = True if smoke_raw is None else (smoke_raw >= 250)

    all_positive = (
        risk_extreme
        and satellite_or_vision_positive
        and humidity_dry
        and temperature_high
        and wind_active
        and smoke_ok
    )

    missing = []
    if not risk_extreme:
        missing.append("risk_not_EXTREME")
    if not satellite_or_vision_positive:
        missing.append("no_satellite_or_vision_fire")
    if not humidity_dry:
        missing.append("humidity_not_dry")
    if not temperature_high:
        missing.append("temp_not_high")
    if not wind_active:
        missing.append("wind_too_calm")
    if not smoke_ok:
        missing.append("mq2_smoke_low")

    return {
        "risk_extreme": risk_extreme,
        "satellite_or_vision_positive": satellite_or_vision_positive,
        "humidity_dry": humidity_dry,
        "temperature_high": temperature_high,
        "wind_active": wind_active,
        "smoke_positive": smoke_ok,
        "values": {
            "score": risk_score,
            "temperature_c": temperature_c,
            "humidity_pct": humidity_pct,
            "wind_speed_ms": wind_speed_ms,
            "smoke_raw": smoke_raw,
            "hotspots_count": hotspots_count,
        },
        "all_positive": all_positive,
        "missing": missing,
    }


def build_bilingual_alert_payload(
    site: Site,
    risk_level: str,
    risk_score: float,
    distance_km: float,
    reason: str = "risk_threshold",
    aspects_check: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    now_str = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    maps_url = f"https://maps.google.com/?q={site.lat:.5f},{site.lon:.5f}"

    sms_en = (
        f"[FIREGUARD ALERT] {risk_level} ({risk_score}/100) at {site.name}, {site.district}. "
        f"Coords: {site.lat:.4f},{site.lon:.4f} | Map: {maps_url} | Time: {now_str}"
    )
    sms_ne = (
        f"[फायरगार्ड चेतावनी] {site.name} ({site.district}) मा वन डढेलो जोखिम {risk_level} ({risk_score}/100) "
        f"पुगेको छ। स्थान: {site.lat:.4f},{site.lon:.4f} | नक्सा: {maps_url} | समय: {now_str}"
    )
    voice_script = (
        f"Emergency FireGuard alert! A confirmed {risk_level} forest fire has been detected at "
        f"{site.name} in {site.district} district, {distance_km:.1f} kilometers from your station. "
        f"All satellite, camera, humidity, temperature, and wind indicators confirm active fire danger. "
        f"Risk score is {risk_score:.0f} out of 100. Immediate response requested."
    )
    return {
        "site_id": site.id,
        "site_name": site.name,
        "district": site.district,
        "risk_level": risk_level,
        "risk_score": risk_score,
        "reason": reason,
        "distance_km": round(distance_km, 2),
        "maps_url": maps_url,
        "message_en": sms_en,
        "message_ne": sms_ne,
        "combined_sms": f"{sms_en}\n{sms_ne}",
        "voice_script": voice_script,
        "aspects_check": aspects_check or {},
        "ts": now_str,
    }


class AlertService:
    def __init__(self, repo: Repository, provider: Optional[NotificationProvider] = None) -> None:
        self.repo = repo
        self.provider = provider or get_notification_provider()
        self.settings = get_settings()

    async def evaluate_and_dispatch(
        self,
        site: Site,
        new_level: str,
        new_score: float,
        confirmed_detection: bool = False,
        force_bypass_cooldown: bool = False,
        hotspots_count: int = 0,
    ) -> List[Alert]:
        """Evaluate cooldown, escalation, hysteresis, and all-aspects auto-call consensus."""
        now = datetime.now(timezone.utc)

        if site.last_alert_level and new_score < DEESCALATION_HYSTERESIS_SCORE and not confirmed_detection:
            site.last_alert_level = None
            await self.repo.update_site(site)
            return []

        is_alertable = LEVEL_RANK.get(new_level, 0) >= LEVEL_RANK["VERY_HIGH"] or confirmed_detection
        if not is_alertable:
            return []

        if not force_bypass_cooldown:
            if site.last_alert_at is not None:
                last_at = site.last_alert_at
                if last_at.tzinfo is None:
                    last_at = last_at.replace(tzinfo=timezone.utc)
                if now - last_at < timedelta(minutes=self.settings.ALERT_COOLDOWN_MINUTES):
                    prev_rank = LEVEL_RANK.get(site.last_alert_level or "LOW", 0)
                    if LEVEL_RANK.get(new_level, 0) <= prev_rank:
                        return []
            if site.last_alert_level is not None:
                prev_rank = LEVEL_RANK.get(site.last_alert_level, 0)
                if LEVEL_RANK.get(new_level, 0) <= prev_rank and not confirmed_detection:
                    return []

        nearest = await self.repo.find_nearest_authorities(site.lat, site.lon, limit=2)
        if not nearest:
            logger.warning("No active authorities found for alert dispatch", extra={"extra_data": {"site_id": site.id}})
            return []

        # Gather latest environmental aspects for the automatic call consensus gate
        latest_tel = await self.repo.get_latest_telemetry(site.id)
        smoke_cached = await get_cache().get(f"smoke:{site.id}")
        smoke_raw = int(smoke_cached["smoke_raw"]) if smoke_cached and "smoke_raw" in smoke_cached else None

        aspects_check = evaluate_call_consensus(
            risk_level=new_level,
            risk_score=new_score,
            confirmed_detection=confirmed_detection,
            hotspots_count=hotspots_count,
            temperature_c=latest_tel.temperature_c if latest_tel else None,
            humidity_pct=latest_tel.humidity_pct if latest_tel else None,
            wind_speed_ms=latest_tel.wind_speed_ms if latest_tel else None,
            smoke_raw=smoke_raw,
        )

        created_alerts: List[Alert] = []
        reason = "confirmed_detection" if confirmed_detection else "risk_threshold"
        for auth, dist_km in nearest:
            payload = build_bilingual_alert_payload(
                site, new_level, new_score, dist_km, reason=reason, aspects_check=aspects_check
            )
            sms_res = await self.provider.send_sms(auth.phone, payload["combined_sms"])
            sms_alert = Alert(
                site_id=site.id,
                authority_id=auth.id,
                risk_level=new_level,
                risk_score=new_score,
                channel="sms",
                recipient=f"{auth.name} ({auth.phone})",
                status=sms_res.status,
                payload=payload,
            )
            created_alerts.append(await self.repo.add_alert(sms_alert))

            # Automatic voice call ONLY triggers when EXTREME + all environmental/satellite/vision aspects are positive
            if aspects_check["all_positive"]:
                call_res = await self.provider.place_call(auth.phone, payload["voice_script"])
                call_alert = Alert(
                    site_id=site.id,
                    authority_id=auth.id,
                    risk_level=new_level,
                    risk_score=new_score,
                    channel="call",
                    recipient=f"{auth.name} ({auth.phone})",
                    status=call_res.status,
                    payload=dict(payload),
                )
                saved_call = await self.repo.add_alert(call_alert)
                kokoro_ready = (
                    Path(self.settings.KOKORO_MODEL_PATH).exists()
                    and Path(self.settings.KOKORO_VOICES_PATH).exists()
                )
                if kokoro_ready:
                    updated_payload = dict(saved_call.payload)
                    updated_payload["audio_url"] = f"/api/v1/alerts/{saved_call.id}/audio"
                    updated_payload["voice_model"] = f"kokoro-82m ({self.settings.KOKORO_VOICE_ID})"
                    saved_call.payload = updated_payload
                    saved_call = await self.repo.update_alert(saved_call)
                    asyncio.create_task(
                        asyncio.to_thread(synthesize_call_audio, saved_call.id, payload["voice_script"])
                    )
                created_alerts.append(saved_call)

        site.last_alert_level = new_level
        site.last_alert_at = now
        await self.repo.update_site(site)
        return created_alerts
