"""Alerting pipeline: nearest-2 authority lookup, bilingual EN+NE messages, cooldown & hysteresis."""

from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from app.config import get_settings
from app.db.models import Alert, Site
from app.db.repository import Repository
from app.logging_config import get_logger
from app.services.notifications import NotificationProvider, get_notification_provider
from app.services.risk import LEVEL_RANK

logger = get_logger(__name__)

# Hysteresis threshold: once alerted, score must drop below 60.0 to clear escalation state
DEESCALATION_HYSTERESIS_SCORE = 60.0


def build_bilingual_alert_payload(
    site: Site, risk_level: str, risk_score: float, distance_km: float, reason: str = "risk_threshold"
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
        f"Attention FireGuard responder. A {risk_level} forest fire alert has been triggered at "
        f"{site.name} in {site.district} district, approximately {distance_km:.1f} kilometers from your station. "
        f"Risk score is {risk_score} out of 100. Please check FireGuard Nexus immediately."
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
    ) -> List[Alert]:
        """Evaluate cooldown, escalation, and hysteresis; dispatch SMS + call to nearest 2 active authorities."""
        now = datetime.now(timezone.utc)

        # Hysteresis: reset last_alert_level only when score drops well below VERY_HIGH
        if site.last_alert_level and new_score < DEESCALATION_HYSTERESIS_SCORE and not confirmed_detection:
            site.last_alert_level = None
            await self.repo.update_site(site)
            return []

        is_alertable = LEVEL_RANK.get(new_level, 0) >= LEVEL_RANK["VERY_HIGH"] or confirmed_detection
        if not is_alertable:
            return []

        if not force_bypass_cooldown:
            # Cooldown check (30 min)
            if site.last_alert_at is not None:
                last_at = site.last_alert_at
                if last_at.tzinfo is None:
                    last_at = last_at.replace(tzinfo=timezone.utc)
                if now - last_at < timedelta(minutes=self.settings.ALERT_COOLDOWN_MINUTES):
                    # Allow only if level strictly increased (e.g. VERY_HIGH -> EXTREME)
                    prev_rank = LEVEL_RANK.get(site.last_alert_level or "LOW", 0)
                    if LEVEL_RANK.get(new_level, 0) <= prev_rank:
                        return []
            # Escalation-only check even after cooldown if same level was already alerted
            if site.last_alert_level is not None:
                prev_rank = LEVEL_RANK.get(site.last_alert_level, 0)
                if LEVEL_RANK.get(new_level, 0) <= prev_rank and not confirmed_detection:
                    return []

        nearest = await self.repo.find_nearest_authorities(site.lat, site.lon, limit=2)
        if not nearest:
            logger.warning("No active authorities found for alert dispatch", extra={"extra_data": {"site_id": site.id}})
            return []

        created_alerts: List[Alert] = []
        reason = "confirmed_detection" if confirmed_detection else "risk_threshold"
        for auth, dist_km in nearest:
            payload = build_bilingual_alert_payload(site, new_level, new_score, dist_km, reason=reason)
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

            call_res = await self.provider.place_call(auth.phone, payload["voice_script"])
            call_alert = Alert(
                site_id=site.id,
                authority_id=auth.id,
                risk_level=new_level,
                risk_score=new_score,
                channel="call",
                recipient=f"{auth.name} ({auth.phone})",
                status=call_res.status,
                payload=payload,
            )
            created_alerts.append(await self.repo.add_alert(call_alert))

        site.last_alert_level = new_level
        site.last_alert_at = now
        await self.repo.update_site(site)
        return created_alerts
