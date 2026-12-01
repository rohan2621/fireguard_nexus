"""Tests for SMS alerting pipeline, cooldown & hysteresis, & NOTIFY_PROVIDER seam."""

from datetime import datetime, timezone
import pytest

from app.config import get_settings
from app.db.models import Site, Telemetry
from app.db.repository import SQLAlchemyRepository
from app.db.session import AsyncSessionLocal
from app.services.alerts import AlertService
from app.services.notifications import (
    LogProvider,
    SparrowSmsProvider,
    TwilioProvider,
    get_notification_provider,
)


def test_notify_provider_env_switch(monkeypatch):
    monkeypatch.setenv("NOTIFY_PROVIDER", "log")
    get_settings.cache_clear()
    assert isinstance(get_notification_provider(), LogProvider)

    monkeypatch.setenv("NOTIFY_PROVIDER", "twilio")
    get_settings.cache_clear()
    assert isinstance(get_notification_provider(), TwilioProvider)

    monkeypatch.setenv("NOTIFY_PROVIDER", "sparrow")
    get_settings.cache_clear()
    assert isinstance(get_notification_provider(), SparrowSmsProvider)

    monkeypatch.setenv("NOTIFY_PROVIDER", "log")
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_alert_cooldown_escalation_and_hysteresis(client):
    async with AsyncSessionLocal() as session:
        repo = SQLAlchemyRepository(session)
        site = Site(
            id="site-alert-test",
            name="Alert Test Forest",
            district="Chitwan",
            province="Bagmati",
            lat=27.55,
            lon=84.33,
            elevation_m=200.0,
            slope_deg=15.0,
            data_mode="hybrid",
        )
        await repo.create_site(site)

        await repo.add_telemetry(
            Telemetry(
                site_id=site.id,
                device_id="test-dev",
                ts=datetime.now(timezone.utc),
                source="sensor",
                simulated=False,
                temperature_c=38.0,
                humidity_pct=19.0,
                wind_speed_ms=9.0,
            )
        )

        svc = AlertService(repo, provider=LogProvider())

        # 1. Crossing VERY_HIGH -> SMS only (2 nearest authorities x 1 SMS = 2 alerts)
        alerts1 = await svc.evaluate_and_dispatch(site, "VERY_HIGH", 75.0)
        assert len(alerts1) == 2
        assert all(a.channel == "sms" and a.status == "dry_run" for a in alerts1)
        assert "फायरगार्ड चेतावनी" in alerts1[0].payload["message_ne"]

        # 2. Same level within 30-min cooldown -> suppressed
        alerts2 = await svc.evaluate_and_dispatch(site, "VERY_HIGH", 78.0)
        assert len(alerts2) == 0

        # 3. Escalation to EXTREME + confirmed detection -> SMS dispatch (no external auto-call outside demo)
        alerts3 = await svc.evaluate_and_dispatch(site, "EXTREME", 92.0, confirmed_detection=True)
        assert len(alerts3) == 2
        assert all(a.channel == "sms" for a in alerts3)

        # 4. Drop to 65 (still >= 60 hysteresis) -> does not clear last_alert_level
        alerts4 = await svc.evaluate_and_dispatch(site, "HIGH", 65.0)
        assert len(alerts4) == 0
        assert site.last_alert_level == "EXTREME"

        # 5. Drop below 60 -> hysteresis clears last_alert_level
        alerts5 = await svc.evaluate_and_dispatch(site, "MODERATE", 45.0)
        assert len(alerts5) == 0
        assert site.last_alert_level is None

        # Ack one alert via API
        ack_resp = client.post(f"/api/v1/alerts/{alerts1[0].id}/ack", json={"acked_by": "ranger-ram"})
        assert ack_resp.status_code == 200
        assert ack_resp.json()["status"] == "acked"
        assert ack_resp.json()["acked_by"] == "ranger-ram"
