"""Integration tests for core API endpoints, 30 seeded sites, telemetry, and 5-min hybrid fallback."""

from datetime import datetime, timedelta, timezone
import pytest
from sqlalchemy import update

from app.config import get_settings
from app.db.models import Telemetry
from app.db.session import AsyncSessionLocal


def test_health_and_seeded_sites_and_stats(client):
    r = client.get("/api/v1/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"

    sites = client.get("/api/v1/sites").json()
    assert len(sites) >= 30

    stats = client.get("/api/v1/stats").json()
    assert "sites_by_level" in stats
    assert stats["devices_online"] >= 0
    assert stats["avg_risk"] > 0

    # Check risk endpoint for first seeded site
    sid = sites[0]["id"]
    risk = client.get(f"/api/v1/sites/{sid}/risk")
    assert risk.status_code == 200
    rj = risk.json()
    assert rj["model"] in ("civil-eng-v1", "rules-v1")
    assert rj["source"] in ("sensor", "online", "stale")
    assert len(rj["factors"]) >= 4


def test_auth_login_and_devices_and_authorities(client):
    login = client.post("/api/v1/auth/login", json={"username": "admin", "password": "admin"})
    assert login.status_code == 200
    assert "access_token" in login.json()

    bad = client.post("/api/v1/auth/login", json={"username": "admin", "password": "wrong"})
    assert bad.status_code == 401

    devs = client.get("/api/v1/devices").json()
    assert len(devs) >= 11
    sim_devs = [d for d in devs if d["id"].startswith("sim-dev-")]
    assert len(sim_devs) == 10
    assert all(d["simulated"] is True for d in sim_devs)
    arduino = [d for d in devs if d["id"] == "arduino-uno-exhibition"]
    assert len(arduino) == 1 and arduino[0]["simulated"] is False

    auths = client.get("/api/v1/authorities").json()
    assert len(auths) >= 15


def test_telemetry_validation_and_ingestion(client):
    key = get_settings().DEVICE_API_KEY

    # Bad key rejected
    r_bad_key = client.post(
        "/api/v1/telemetry",
        headers={"X-Device-Key": "wrong-key"},
        json={"device_id": "sim-dev-01", "temperature_c": 28.0, "humidity_pct": 50.0, "wind_speed_ms": 3.0},
    )
    assert r_bad_key.status_code == 401

    # Nonsense sensor reading (loose wire: 500C) rejected by Pydantic range validation
    r_nonsense = client.post(
        "/api/v1/telemetry",
        headers={"X-Device-Key": key},
        json={"device_id": "sim-dev-01", "temperature_c": 500.0, "humidity_pct": 50.0, "wind_speed_ms": 3.0},
    )
    assert r_nonsense.status_code == 422

    # Valid telemetry accepted
    r_ok = client.post(
        "/api/v1/telemetry",
        headers={"X-Device-Key": key},
        json={"device_id": "sim-dev-01", "temperature_c": 31.5, "humidity_pct": 38.0, "wind_speed_ms": 5.2},
    )
    assert r_ok.status_code == 200
    assert r_ok.json()["simulated"] is True


@pytest.mark.asyncio
async def test_hybrid_5_min_stale_fallback_flips_source_to_online(client):
    # First post fresh sensor telemetry for site-chitwan-kasara via sim-dev-01
    key = get_settings().DEVICE_API_KEY
    r = client.post(
        "/api/v1/telemetry",
        headers={"X-Device-Key": key},
        json={"device_id": "sim-dev-01", "temperature_c": 27.0, "humidity_pct": 55.0, "wind_speed_ms": 2.5},
    )
    assert r.status_code == 200
    site_id = r.json()["site_id"]
    assert client.get(f"/api/v1/sites/{site_id}/risk").json()["source"] == "sensor"

    # Age all sensor telemetry for that site by 6 minutes
    six_min_ago = datetime.now(timezone.utc) - timedelta(minutes=6)
    async with AsyncSessionLocal() as session:
        await session.execute(
            update(Telemetry)
            .where(Telemetry.site_id == site_id, Telemetry.source == "sensor")
            .values(ts=six_min_ago)
        )
        await session.commit()

    # Now /risk must automatically flip source to "online"
    risk_after = client.get(f"/api/v1/sites/{site_id}/risk").json()
    assert risk_after["source"] == "online"
