"""Tests for alerting pipeline, all-aspects EXTREME auto-call gate, Kokoro audio, & NOTIFY_PROVIDER seam."""

from datetime import datetime, timezone
import pytest

from app.config import get_settings
from app.db.models import Site, Telemetry
from app.db.repository import SQLAlchemyRepository
from app.db.session import AsyncSessionLocal
from app.services.alerts import AlertService, evaluate_call_consensus
from app.services.notifications import (
    InoutBotProvider,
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

    monkeypatch.setenv("NOTIFY_PROVIDER", "inoutbot")
    get_settings.cache_clear()
    assert isinstance(get_notification_provider(), InoutBotProvider)

    monkeypatch.setenv("NOTIFY_PROVIDER", "log")
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_inoutbot_provider_routing_and_call(monkeypatch):
    import httpx

    monkeypatch.setenv("NOTIFY_PROVIDER", "inoutbot")
    monkeypatch.setenv("INOUTBOT_API_KEY", "test-inout-key")
    monkeypatch.setenv("INOUTBOT_DEFAULT_PHONE", "")
    get_settings.cache_clear()

    # 1. Seeded fake authority number (+977-98000000XX) without default phone -> safe dry_run skip
    p1 = InoutBotProvider()
    res1 = await p1.place_call("+977-9800000001", "Fire detected at Chitwan")
    assert res1.status == "dry_run"
    assert res1.provider == "inoutbot"

    # 2. Real number (or seeded redirected to INOUTBOT_DEFAULT_PHONE) -> hits https://api.inout.bot/call
    captured = {}

    class DummyResp:
        status_code = 200
        text = "APIKey is Correct 👍<br>🔔 Ringing 9779812345678 phone number..."
        def raise_for_status(self):
            return None

    class DummyClient:
        def __init__(self, *args, **kwargs):
            pass
        async def __aenter__(self):
            return self
        async def __aexit__(self, *args):
            return False
        async def get(self, url, params=None):
            captured["url"] = url
            captured["params"] = params
            return DummyResp()

    monkeypatch.setattr(httpx, "AsyncClient", DummyClient)
    monkeypatch.setenv("INOUTBOT_DEFAULT_PHONE", "+9779812345678")
    get_settings.cache_clear()

    p2 = InoutBotProvider()
    res2 = await p2.place_call("+977-9800000002", "Emergency fire alert at Chitwan!")
    assert res2.status == "sent"
    assert captured["url"] == "https://api.inout.bot/call"
    assert captured["params"]["phone"] == "+9779812345678"
    assert captured["params"]["apikey"] == "test-inout-key"
    assert "Emergency fire alert" in captured["params"]["message"]

    # 3. InOut.bot returning HTTP 200 with error HTML body -> marked as failed
    DummyResp.text = "⚠️ Wrong APIkey ⚠️"
    res3 = await p2.place_call("+9779812345678", "Test")
    assert res3.status == "failed"
    assert "Wrong APIkey" in res3.detail

    monkeypatch.setenv("NOTIFY_PROVIDER", "log")
    get_settings.cache_clear()


def test_all_aspects_auto_call_consensus_gate():
    # Missing EXTREME or high humidity -> no auto-call
    c1 = evaluate_call_consensus("VERY_HIGH", 78.0, True, 0, 36.0, 22.0, 8.0)
    assert c1["all_positive"] is False
    assert "risk_not_EXTREME" in c1["missing"]

    # EXTREME but humidity is high (72%) -> no auto-call
    c2 = evaluate_call_consensus("EXTREME", 88.0, True, 0, 35.0, 72.0, 7.0)
    assert c2["all_positive"] is False
    assert "humidity_not_dry" in c2["missing"]

    # EXTREME + vision/satellite + dry humidity + high temp + wind -> ALL POSITIVE -> CALL!
    c3 = evaluate_call_consensus("EXTREME", 91.0, True, 0, 37.5, 20.0, 8.5, smoke_raw=450)
    assert c3["all_positive"] is True
    assert c3["missing"] == []


@pytest.mark.asyncio
async def test_alert_cooldown_escalation_hysteresis_and_kokoro_call(client):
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

        # Seed hot, dry, windy telemetry so all environmental aspects are positive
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

        # 1. Crossing VERY_HIGH -> SMS only (2 authorities x 1 SMS = 2 alerts; call suppressed because not EXTREME)
        alerts1 = await svc.evaluate_and_dispatch(site, "VERY_HIGH", 75.0)
        assert len(alerts1) == 2
        assert all(a.channel == "sms" and a.status == "dry_run" for a in alerts1)
        assert "फायरगार्ड चेतावनी" in alerts1[0].payload["message_ne"]

        # 2. Same level within 30-min cooldown -> suppressed
        alerts2 = await svc.evaluate_and_dispatch(site, "VERY_HIGH", 78.0)
        assert len(alerts2) == 0

        # 3. Escalation to EXTREME + confirmed vision/satellite + all weather aspects -> SMS + automatic CALL!
        alerts3 = await svc.evaluate_and_dispatch(site, "EXTREME", 92.0, confirmed_detection=True)
        assert len(alerts3) == 4
        call_alerts = [a for a in alerts3 if a.channel == "call"]
        assert len(call_alerts) == 2
        if "audio_url" in call_alerts[0].payload:
            import asyncio
            wav_resp = None
            for _ in range(30):
                wav_resp = client.get(call_alerts[0].payload["audio_url"])
                if wav_resp.status_code == 200:
                    break
                await asyncio.sleep(1.0)
            assert wav_resp is not None and wav_resp.status_code == 200
            assert wav_resp.headers["content-type"].startswith("audio/wav")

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
