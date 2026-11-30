"""Tests for /demo/scenario, WebSocket live events, real YOLOv8 + mock /detect, /simulate/spread, /streams."""

import io
import subprocess
import time
from pathlib import Path
from PIL import Image

from app.config import get_settings
from app.services.vision import get_detector


def _make_orange_fire_image() -> bytes:
    img = Image.new("RGB", (200, 200), color=(240, 80, 15))
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    return buf.getvalue()


def _make_green_forest_image() -> bytes:
    img = Image.new("RGB", (200, 200), color=(34, 110, 42))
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

        events = [ws.receive_json() for _ in range(3)]
        types = {e["type"] for e in events}
        assert "risk_update" in types or "alert" in types or "detection" in types

    reset_resp = client.post(
        "/api/v1/demo/scenario",
        json={"site_id": "site-chitwan-sauraha", "scenario": "reset"},
    )
    assert reset_resp.status_code == 200


def test_real_yolov8_detection_on_wildfire_and_forest_images(client):
    wildfire = Path("data/test_images/real_wildfire.jpg")
    forest = Path("data/test_images/real_green_forest.jpg")
    if not (wildfire.exists() and forest.exists() and Path("weights/fire_yolov8n.pt").exists()):
        return

    # 1. Green forest -> NO_FIRE with real YOLOv8
    r_forest = client.post(
        "/api/v1/detect",
        data={"site_id": "site-parsa-amlekhganj", "camera_id": "cam-yolo-real"},
        files={"file": ("forest.jpg", forest.read_bytes(), "image/jpeg")},
    )
    assert r_forest.status_code == 200
    jf = r_forest.json()
    assert jf["mock"] is False
    assert jf["is_real_model"] is True
    assert jf["provider"] == "yolov8"
    assert jf["is_real_fire"] is False
    assert jf["prediction"] == "NO_FIRE"

    # 2. Real wildfire -> 2 frames confirm REAL_FIRE
    fire_bytes = wildfire.read_bytes()
    r1 = client.post(
        "/api/v1/detect",
        data={"site_id": "site-parsa-amlekhganj", "camera_id": "cam-yolo-real"},
        files={"file": ("wildfire1.jpg", fire_bytes, "image/jpeg")},
    )
    assert r1.status_code == 200
    j1 = r1.json()
    assert j1["mock"] is False
    assert j1["is_real_model"] is True
    assert j1["is_real_fire"] is True
    assert j1["prediction"] == "SUSPECTED_FIRE"
    assert j1["confirmed"] is False

    r2 = client.post(
        "/api/v1/detect",
        data={"site_id": "site-parsa-amlekhganj", "camera_id": "cam-yolo-real"},
        files={"file": ("wildfire2.jpg", fire_bytes, "image/jpeg")},
    )
    assert r2.status_code == 200
    j2 = r2.json()
    assert j2["mock"] is False
    assert j2["is_real_model"] is True
    assert j2["is_real_fire"] is True
    assert j2["prediction"] == "REAL_FIRE"
    assert j2["confirmed"] is True
    assert j2["alerts_triggered"] >= 2


def test_vision_mock_fallback_when_weights_missing(client, monkeypatch):
    det = get_detector()
    orig_mock = det._mock_mode
    det._mock_mode = True
    try:
        img_bytes = _make_orange_fire_image()
        r1 = client.post(
            "/api/v1/detect",
            data={"site_id": "site-parsa-amlekhganj", "camera_id": "cam-mock-fallback"},
            files={"file": ("frame1.jpg", img_bytes, "image/jpeg")},
        )
        assert r1.status_code == 200
        j1 = r1.json()
        assert j1["mock"] is True
        assert j1["is_real_model"] is False
        assert j1["is_real_fire"] is True
        assert j1["confirmed"] is False

        r2 = client.post(
            "/api/v1/detect",
            data={"site_id": "site-parsa-amlekhganj", "camera_id": "cam-mock-fallback"},
            files={"file": ("frame2.jpg", img_bytes, "image/jpeg")},
        )
        assert r2.status_code == 200
        assert r2.json()["confirmed"] is True

        r3 = client.post(
            "/api/v1/detect",
            data={"site_id": "site-parsa-amlekhganj", "camera_id": "cam-mock-clean"},
            files={"file": ("forest.jpg", _make_green_forest_image(), "image/jpeg")},
        )
        assert r3.status_code == 200
        assert r3.json()["is_real_fire"] is False
        assert r3.json()["prediction"] == "NO_FIRE"

        # Hysteresis check: 1 clear frame after confirmation holds REAL_FIRE; 3 clear frames reset to NO_FIRE
        r_hold = client.post(
            "/api/v1/detect",
            data={"site_id": "site-parsa-amlekhganj", "camera_id": "cam-mock-fallback"},
            files={"file": ("forest1.jpg", _make_green_forest_image(), "image/jpeg")},
        )
        assert r_hold.json()["prediction"] == "REAL_FIRE"
        for _ in range(2):
            r_clear = client.post(
                "/api/v1/detect",
                data={"site_id": "site-parsa-amlekhganj", "camera_id": "cam-mock-fallback"},
                files={"file": ("forest_clear.jpg", _make_green_forest_image(), "image/jpeg")},
            )
        assert r_clear.json()["prediction"] == "NO_FIRE"
    finally:
        det._mock_mode = orig_mock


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
    assert client.get("/").status_code == 200
    assert client.get("/satellite-cam").status_code == 200

    wildfire = Path("data/test_images/real_wildfire.jpg")
    img_bytes = wildfire.read_bytes() if wildfire.exists() else _make_orange_fire_image()
    det = client.post(
        "/api/v1/detect",
        data={"site_id": "site-chitwan-kasara", "camera_id": "smartphone-satellite"},
        files={"file": ("wildfire.jpg", img_bytes, "image/jpeg")},
    )
    assert det.status_code == 200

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

    readings = client.get("/api/v1/exhibition/readings?site_id=site-chitwan-kasara")
    assert readings.status_code == 200
    rj = readings.json()
    assert rj["thermometer"]["temperature_c"] == 36.0
    assert rj["smoke_detector"]["smoke_raw"] == 480
    assert rj["calculated_risk"]["score"] >= 50.0
    assert rj["calculated_risk"]["consensus"]["smoke_positive"] is True
    assert rj["camera"]["has_frame"] is True

    frame_resp = client.get("/api/v1/exhibition/latest-frame/site-chitwan-kasara")
    assert frame_resp.status_code == 200
    assert frame_resp.headers["content-type"].startswith("image/jpeg")

    fus = client.post("/api/v1/exhibition/evaluate?site_id=site-chitwan-kasara")
    assert fus.status_code == 200
    fj = fus.json()
    assert fj["stage1_vision"]["detected"] is True
    assert fj["stage2_iot_sensors"]["confirmed"] is True
    assert fj["decision"] == "CONFIRMED_FIRE_CALL_OFFICERS"
    assert len(fj["alerts_created"]) >= 2


def test_stream_upload_mp4_video_monitoring(client):
    wildfire = Path("data/test_images/real_wildfire.jpg")
    clip_path = Path("data/test_fire_clip.mp4")
    clip_path.parent.mkdir(parents=True, exist_ok=True)
    if wildfire.exists():
        subprocess.run(
            [
                "ffmpeg", "-y", "-loop", "1", "-i", str(wildfire), "-t", "2",
                "-vf", "scale=640:-2", "-pix_fmt", "yuv420p", str(clip_path),
            ],
            check=True,
            capture_output=True,
        )
    else:
        subprocess.run(
            [
                "ffmpeg", "-y", "-f", "lavfi", "-i", "color=c=0xFF5511:s=320x240:d=2",
                "-pix_fmt", "yuv420p", str(clip_path),
            ],
            check=True,
            capture_output=True,
        )

    with clip_path.open("rb") as f:
        r = client.post(
            "/api/v1/streams/upload-video",
            data={"site_id": "site-chitwan-kasara", "name": "Real Wildfire MP4 CCTV", "interval_sec": "1.0"},
            files={"file": ("test_fire_clip.mp4", f, "video/mp4")},
        )
    assert r.status_code == 200
    stream_id = r.json()["stream_id"]

    cur = None
    for _ in range(25):
        lst = client.get("/api/v1/streams").json()
        cur = next(x for x in lst if x["stream_id"] == stream_id)
        if cur["frames_analyzed"] >= 1:
            break
        time.sleep(0.3)

    assert cur is not None and cur["frames_analyzed"] >= 1
    assert cur["last_detection"]["is_real_fire"] is True
    frame_resp = client.get(f"/api/v1/streams/{stream_id}/frame")
    assert frame_resp.status_code == 200
    assert frame_resp.headers["content-type"].startswith("image/jpeg")

    stop = client.post(f"/api/v1/streams/{stream_id}/stop")
    assert stop.status_code == 200
    assert stop.json()["status"] == "stopped"
