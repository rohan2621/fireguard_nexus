"""Tests for /demo/scenario, WebSocket live events, /detect, /simulate/spread, /risk/grid, /hotspots."""

import io
import time
from PIL import Image


def _make_orange_fire_image() -> bytes:
    img = Image.new("RGB", (200, 200), color=(240, 80, 15))
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    return buf.getvalue()


def test_demo_scenario_fire_detected_and_websocket(client):
    with client.websocket_connect("/api/v1/ws/live") as ws:
        t0 = time.perf_counter()
        resp = client.post(
            "/api/v1/demo/scenario",
            json={"site_id": "site-chitwan-sauraha", "scenario": "fire_detected"},
        )
        elapsed = time.perf_counter() - t0
        assert resp.status_code == 200
        assert elapsed < 2.0
        data = resp.json()
        assert data["simulated"] is True
        assert data["risk"]["level"] in ("VERY_HIGH", "EXTREME")
        assert len(data["alerts_created"]) >= 2
        assert all(a["status"] == "dry_run" for a in data["alerts_created"])

        # Receive at least one WebSocket event emitted by the scenario
        events = [ws.receive_json() for _ in range(3)]
        types = {e["type"] for e in events}
        assert "risk_update" in types or "alert" in types or "detection" in types

    # Reset scenario
    reset_resp = client.post(
        "/api/v1/demo/scenario",
        json={"site_id": "site-chitwan-sauraha", "scenario": "reset"},
    )
    assert reset_resp.status_code == 200


def test_vision_mock_detection_and_2_frame_confirmation(client):
    img_bytes = _make_orange_fire_image()

    # Frame 1: not yet confirmed (requires 2 consecutive frames)
    r1 = client.post(
        "/api/v1/detect",
        data={"site_id": "site-parsa-amlekhganj", "camera_id": "cam-test-01"},
        files={"file": ("frame1.jpg", img_bytes, "image/jpeg")},
    )
    assert r1.status_code == 200
    j1 = r1.json()
    assert j1["mock"] is True
    assert j1["confirmed"] is False
    assert j1["consecutive_hits"] == 1

    # Frame 2: confirmed!
    r2 = client.post(
        "/api/v1/detect",
        data={"site_id": "site-parsa-amlekhganj", "camera_id": "cam-test-01"},
        files={"file": ("frame2.jpg", img_bytes, "image/jpeg")},
    )
    assert r2.status_code == 200
    j2 = r2.json()
    assert j2["mock"] is True
    assert j2["confirmed"] is True
    assert j2["consecutive_hits"] == 2
    assert j2["alerts_triggered"] >= 2


def test_spread_simulation_risk_grid_and_hotspots(client):
    spread = client.post(
        "/api/v1/simulate/spread",
        json={
            "lat": 27.5535,
            "lon": 84.3364,
            "wind_speed_ms": 8.0,
            "wind_dir_deg": 240.0,
            "humidity_pct": 25.0,
            "slope_deg": 18.0,
        },
    )
    assert spread.status_code == 200
    sj = spread.json()
    assert len(sj["polygons"]["features"]) == 3
    assert [f["properties"]["minutes"] for f in sj["polygons"]["features"]] == [30, 60, 120]
    assert "simplified" in sj["disclaimer"].lower()

    grid = client.get("/api/v1/risk/grid?bbox=84.30,27.52,84.36,27.58")
    assert grid.status_code == 200
    assert grid.json()["type"] == "FeatureCollection"

    hotspots = client.get("/api/v1/hotspots?bbox=80.0,26.3,88.2,30.5")
    assert hotspots.status_code == 200
    assert "hotspots" in hotspots.json()


def test_exhibition_ui_and_two_stage_fusion(client):
    from app.config import get_settings

    assert client.get("/").status_code == 200
    assert client.get("/satellite-cam").status_code == 200

    # 1. Upload candle flame frame -> Stage 1 vision positive
    img_bytes = _make_orange_fire_image()
    det = client.post(
        "/api/v1/detect",
        data={"site_id": "site-chitwan-kasara", "camera_id": "smartphone-satellite"},
        files={"file": ("candle.jpg", img_bytes, "image/jpeg")},
    )
    assert det.status_code == 200

    # 2. Send Arduino Uno telemetry with smoke spike -> Stage 2 sensor positive
    tel = client.post(
        "/api/v1/telemetry",
        headers={"X-Device-Key": get_settings().DEVICE_API_KEY},
        json={
            "device_id": "arduino-uno-exhibition",
            "temperature_c": 36.0,
            "humidity_pct": 28.0,
            "wind_speed_ms": 5.5,
            "smoke_raw": 480,
        },
    )
    assert tel.status_code == 200

    # 3. Two-stage fusion confirms and creates nearest-officer alerts
    fus = client.post("/api/v1/exhibition/evaluate?site_id=site-chitwan-kasara")
    assert fus.status_code == 200
    fj = fus.json()
    assert fj["stage1_vision"]["detected"] is True
    assert fj["stage2_iot_sensors"]["confirmed"] is True
    assert fj["decision"] == "CONFIRMED_FIRE_CALL_OFFICERS"
    assert len(fj["alerts_created"]) >= 2
