"""Tests for /demo/scenario, WebSocket live events, real YOLOv8 + mock /detect, /simulate/spread, /streams."""

import io
import shutil
import subprocess
import time
from pathlib import Path
from PIL import Image
import pytest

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
    # FFmpeg is optional; skip this integration case when the host lacks it.
    if shutil.which("ffmpeg") is None:
        pytest.skip("ffmpeg is required to generate the MP4 test clip")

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


def test_demo_only_usb_phone_integration(client, monkeypatch):
    from types import SimpleNamespace
    from app.services import usb_phone

    settings = get_settings()
    orig_demo = settings.DEMO_MODE

    # 1. Non-demo /calls endpoint must be gone (404), and Demo USB/Voice endpoints must be 403 when DEMO_MODE=False
    assert client.get("/api/v1/calls/voices").status_code == 404
    settings.DEMO_MODE = False
    try:
        assert client.get("/api/v1/exhibition/usb-phone/status").status_code == 403
        assert client.get("/api/v1/exhibition/voice/models").status_code == 403
        assert (
            client.post("/api/v1/exhibition/usb-phone/camera-bridge", json={"site_id": "site-chitwan-kasara"}).status_code
            == 403
        )
        assert (
            client.post(
                "/api/v1/exhibition/usb-phone/call",
                json={"to_number": "+9779812345678", "site_id": "site-chitwan-kasara"},
            ).status_code
            == 403
        )
    finally:
        settings.DEMO_MODE = orig_demo

    # 2. Mock ADB subprocess responses in DEMO_MODE=True to verify real ADB command flow
    settings.DEMO_MODE = True
    monkeypatch.setattr(usb_phone, "find_adb_path", lambda: "adb.exe")

    adb_calls = []

    def fake_run(cmd, capture_output=True, text=True, timeout=8.0):
        adb_calls.append(cmd)
        joined = " ".join(cmd)
        if "devices -l" in joined:
            return SimpleNamespace(
                returncode=0,
                stdout="List of devices attached\nR58M123ABC device product:a52q model:SM_A525F device:a52q\n",
                stderr="",
            )
        if "dumpsys battery" in joined:
            return SimpleNamespace(returncode=0, stdout="  level: 84\n", stderr="")
        if "gsm.operator.alpha" in joined:
            return SimpleNamespace(returncode=0, stdout="Ncell\n", stderr="")
        if "reverse --list" in joined:
            return SimpleNamespace(returncode=0, stdout="UsbFfs tcp:8000 tcp:8000\n", stderr="")
        if "resolve-activity" in joined:
            return SimpleNamespace(returncode=0, stdout="name=com.android.server.telecom.components.UserCallActivity\n", stderr="")
        if "dumpsys telecom" in joined:
            return SimpleNamespace(returncode=0, stdout="CallTC@10 [Dec 1] SET_DIALING\n", stderr="")
        return SimpleNamespace(returncode=0, stdout="Starting: Intent { ... }\n", stderr="")

    monkeypatch.setattr(usb_phone.subprocess, "run", fake_run)

    st = client.get("/api/v1/exhibition/usb-phone/status")
    assert st.status_code == 200
    sj = st.json()
    assert sj["connected"] is True
    assert sj["model"] == "SM A525F"
    assert sj["battery_level"] == 84
    assert sj["carrier"] == "Ncell"
    assert sj["camera_bridge_ready"] is True

    bridge = client.post(
        "/api/v1/exhibition/usb-phone/camera-bridge",
        json={"site_id": "site-chitwan-kasara", "open_on_phone": True},
    )
    assert bridge.status_code == 200
    bj = bridge.json()
    assert bj["ok"] is True
    assert bj["opened_on_phone"] is True
    assert any("reverse" in c and "tcp:8000" in c for c in adb_calls)

    # 10-digit Nepal mobile normalizes to +977... and uses direct UserCallActivity component
    call_r = client.post(
        "/api/v1/exhibition/usb-phone/call",
        json={
            "to_number": "9812345678",
            "recipient_name": "Exhibition Tester",
            "site_id": "site-chitwan-kasara",
        },
    )
    assert call_r.status_code == 200
    cj = call_r.json()
    assert cj["status"] == "sent"
    assert cj["provider"] == "android_usb"
    assert any(
        "com.android.server.telecom/.components.UserCallActivity" in " ".join(c)
        and "tel:+9779812345678" in " ".join(c)
        for c in adb_calls
    )

    # Demo Voice Agent works in DEMO_MODE=True
    vm = client.get("/api/v1/exhibition/voice/models")
    assert vm.status_code == 200
    assert len(vm.json()["voices"]) >= 5

    va = client.post(
        "/api/v1/exhibition/voice/ask",
        json={"query": "status report", "site_id": "site-chitwan-kasara"},
    )
    assert va.status_code == 200
    vaj = va.json()
    assert "reply_text" in vaj and "Chitwan" in vaj["reply_text"]


def test_exhibition_zero_fake_data_and_active_sensor_risk(client):
    # Site with zero real sensor/camera readings must return nulls and 0 risk (never fake 26C/52%)
    empty = client.get("/api/v1/exhibition/readings?site_id=site-bardiya-thakurdwara")
    assert empty.status_code == 200
    ej = empty.json()
    assert ej["camera"]["has_reading"] is False
    assert ej["camera"]["confidence"] is None
    assert ej["thermometer"]["has_reading"] is False
    assert ej["thermometer"]["temperature_c"] is None
    assert ej["thermometer"]["humidity_pct"] is None
    assert ej["smoke_detector"]["has_reading"] is False
    assert ej["smoke_detector"]["smoke_raw"] is None
    assert ej["calculated_risk"]["score"] == 0.0
    assert ej["calculated_risk"]["active_sensors"] == 0
    assert ej["calculated_risk"]["consensus"]["decision"] == "NO_REAL_SENSOR_DATA"

    # Camera-only real fire (no thermometer/smoke) calculates risk strictly from camera (active_sensors == 1)
    wildfire = Path("data/test_images/real_wildfire.jpg")
    img_bytes = wildfire.read_bytes() if wildfire.exists() else _make_orange_fire_image()
    det = client.post(
        "/api/v1/detect",
        data={"site_id": "site-bardiya-thakurdwara", "camera_id": "usb-mobile"},
        files={"file": ("wildfire.jpg", img_bytes, "image/jpeg")},
    )
    assert det.status_code == 200
    det_json = det.json()
    assert det_json["frame_width"] > 0 and det_json["frame_height"] > 0

    cam_only = client.get("/api/v1/exhibition/readings?site_id=site-bardiya-thakurdwara")
    assert cam_only.status_code == 200
    cj = cam_only.json()
    assert cj["camera"]["has_reading"] is True
    assert isinstance(cj["camera"]["boxes"], list)
    assert cj["camera"]["frame_width"] > 0 and cj["camera"]["frame_height"] > 0
    assert cj["thermometer"]["has_reading"] is False
    assert cj["thermometer"]["temperature_c"] is None
    assert cj["smoke_detector"]["has_reading"] is False
    assert cj["calculated_risk"]["active_sensors"] == 1
    assert cj["calculated_risk"]["score"] >= 60.0
    assert cj["calculated_risk"]["real_fire"] is True


def test_serial_parsing_ai_toggle_thresholds_and_events(client):
    from app.services.serial_bridge import parse_arduino_json_line
    from app.api.v1.exhibition import compute_exhibition_risk

    # 1. Serial JSON parsing (normal, DHT failure without fake temp, malformed)
    ok = parse_arduino_json_line('{"device_id":"arduino-uno-exhibition","dht_ok":true,"temperature_c":34.5,"humidity_pct":38,"smoke_raw":410}')
    assert ok is not None and ok["temperature_c"] == 34.5 and ok["smoke_raw"] == 410

    dht_fail = parse_arduino_json_line('{"device_id":"arduino-uno-exhibition","dht_ok":false,"temperature_c":null,"humidity_pct":null,"smoke_raw":320}')
    assert dht_fail is not None and dht_fail["temperature_c"] is None and dht_fail["smoke_raw"] == 320

    assert parse_arduino_json_line("not-json-garbage") is None
    assert parse_arduino_json_line('{"temperature_c": "NaN"}') is None

    # 2. Serial status/ports & graceful connect failure when disconnected
    sp = client.get("/api/v1/exhibition/serial/ports")
    assert sp.status_code == 200
    assert "ports" in sp.json()
    sc = client.post("/api/v1/exhibition/serial/connect", json={"port": "COM99", "baud": 9600})
    assert sc.status_code == 400

    # 3. Unsupported upload type rejected & AI pause/resume toggle enforced
    bad_upload = client.post(
        "/api/v1/detect",
        data={"site_id": "site-chitwan-kasara", "camera_id": "cam-test"},
        files={"file": ("bad.txt", b"hello", "text/plain")},
    )
    assert bad_upload.status_code == 415

    paused = client.post("/api/v1/exhibition/ai/toggle", json={"enabled": False})
    assert paused.status_code == 200 and paused.json()["processing_enabled"] is False
    blocked = client.post(
        "/api/v1/detect",
        data={"site_id": "site-chitwan-kasara", "camera_id": "cam-test"},
        files={"file": ("forest.jpg", _make_green_forest_image(), "image/jpeg")},
    )
    assert blocked.status_code == 409
    resumed = client.post("/api/v1/exhibition/ai/toggle", json={"enabled": True})
    assert resumed.status_code == 200 and resumed.json()["processing_enabled"] is True

    # 4. All explicit verification states
    assert compute_exhibition_risk(0.1, False, 24.0, 60.0, 100)["system_state"] == "NORMAL"
    assert compute_exhibition_risk(0.45, False, 24.0, 60.0, 100)["system_state"] == "IMAGE_WARNING"
    assert compute_exhibition_risk(0.1, False, 35.0, 30.0, 100)["system_state"] == "SENSOR_WARNING"
    assert compute_exhibition_risk(0.7, False, 24.0, 60.0, 100)["system_state"] == "POSSIBLE_FIRE"
    assert compute_exhibition_risk(0.7, True, 35.0, 30.0, 420)["system_state"] == "FIRE_CONFIRMED"
    assert compute_exhibition_risk(None, False, 24.0, 60.0, 100, camera_fresh=False)["system_state"] == "CAMERA_OFFLINE"
    assert compute_exhibition_risk(0.1, False, None, None, None, sensor_fresh=False)["system_state"] == "SENSOR_OFFLINE"

    # 5. Configurable thresholds & event history endpoint
    cfg_r = client.post("/api/v1/exhibition/config", json={"temp_threshold_c": 34.0, "smoke_threshold_raw": 350})
    assert cfg_r.status_code == 200
    assert cfg_r.json()["temp_threshold_c"] == 34.0

    ev_r = client.get("/api/v1/exhibition/events?site_id=site-chitwan-kasara")
    assert ev_r.status_code == 200
    assert "events" in ev_r.json()


def test_exhibition_camera_reset(client):
    d = client.post(
        "/api/v1/detect",
        data={"site_id": "site-chitwan-sauraha", "camera_id": "usb-mobile-camera"},
        files={"file": ("frame.jpg", _make_orange_fire_image(), "image/jpeg")},
    )
    assert d.status_code == 200

    before = client.get("/api/v1/exhibition/readings?site_id=site-chitwan-sauraha")
    assert before.status_code == 200
    assert before.json()["camera"]["has_reading"] is True

    rst = client.post("/api/v1/exhibition/camera/reset?site_id=site-chitwan-sauraha")
    assert rst.status_code == 200
    assert rst.json()["ok"] is True
    assert rst.json()["cleared_detections"] >= 1

    after = client.get("/api/v1/exhibition/readings?site_id=site-chitwan-sauraha")
    assert after.status_code == 200
    cam = after.json()["camera"]
    assert cam["has_reading"] is False
    assert cam["has_frame"] is False
    assert cam["prediction"] == "NO_DATA"


@pytest.mark.asyncio
async def test_serial_persist_reading_updates_device_and_readings(client):
    from app.services.serial_bridge import SerialBridgeManager

    mgr = SerialBridgeManager()
    await mgr._persist_reading(
        {
            "device_id": "arduino-uno-exhibition",
            "dht_ok": True,
            "temperature_c": 31.4,
            "humidity_pct": 48.0,
            "smoke_raw": 142,
            "wind_speed_ms": 0.0,
        }
    )

    readings = client.get("/api/v1/exhibition/readings?site_id=site-chitwan-kasara")
    assert readings.status_code == 200
    body = readings.json()
    assert body["thermometer"]["has_reading"] is True
    assert body["thermometer"]["temperature_c"] == 31.4
    assert body["thermometer"]["humidity_pct"] == 48.0
    assert body["smoke_detector"]["has_reading"] is True
    assert body["smoke_detector"]["smoke_raw"] == 142


def test_exhibition_impact_estimate_and_notify_nearest_authority(client):
    wildfire = Path("data/test_images/real_wildfire.jpg")
    img_bytes = wildfire.read_bytes() if wildfire.exists() else _make_orange_fire_image()
    det = client.post(
        "/api/v1/detect",
        data={"site_id": "site-chitwan-kasara", "camera_id": "usb-mobile"},
        files={"file": ("wildfire.jpg", img_bytes, "image/jpeg")},
    )
    assert det.status_code == 200

    readings = client.get("/api/v1/exhibition/readings?site_id=site-chitwan-kasara")
    assert readings.status_code == 200
    body = readings.json()
    impact = body.get("impact_estimate")
    assert impact is not None
    assert impact["horizons"]["60"]["area_hectares"] > 0
    assert impact["horizons"]["120"]["area_hectares"] > impact["horizons"]["60"]["area_hectares"]
    assert impact["economic_impact"]["horizon_60m"]["total_npr"] > 0

    notify = client.post(
        "/api/v1/exhibition/notify-nearest-authority",
        json={"site_id": "site-chitwan-kasara", "open_usb_sms": False},
    )
    assert notify.status_code == 200
    nb = notify.json()
    assert nb["ok"] is True
    assert nb["nearest_authority"]["distance_km"] >= 0
    assert len(nb["alerts_sent"]) >= 1
    assert "FIREGUARD ALERT" in nb["sms_preview"]
    assert len(nb["sms_preview"]) <= 160


def test_demo_test_simulation_brigade_cost_without_sms(client):
    res = client.post(
        "/api/v1/exhibition/test-simulation",
        json={
            "site_id": "site-bardiya-thakurdwara",
            "scenario": "extreme_wildfire",
            "camera_conf": 0.92,
            "temperature_c": 44.0,
            "humidity_pct": 20.0,
            "wind_speed_ms": 11.0,
            "smoke_raw": 750,
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["simulated"] is True
    assert body["sms_sent"] is False
    assert body["impact"]["brigade_dispatch"]["fire_brigades_needed"] >= 1
    assert body["impact"]["economic_impact"]["horizon_60m"]["total_npr"] > 0
    assert "fire brigades" in body["voice_summary"]
