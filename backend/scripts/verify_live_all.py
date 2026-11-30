"""Live end-to-end verification of every FireGuard Nexus endpoint and real-image fire detection."""

import asyncio
import json
from pathlib import Path
import httpx
import websockets

BASE = "http://127.0.0.1:8000"
API = f"{BASE}/api/v1"
DEVICE_KEY = "fireguard-device-key-2026"
IMG_DIR = Path("data/test_images")
IMG_DIR.mkdir(parents=True, exist_ok=True)

REAL_FIRE_TITLE = "File:Very_big_forest_fire_burn_flames.jpg"
REAL_FOREST_TITLE = "File:Pine_forest.jpg"


def download_wikimedia(file_title: str, dest: Path) -> bytes:
    if dest.exists() and dest.stat().st_size > 1000:
        return dest.read_bytes()
    headers = {"User-Agent": "FireGuardNexus/1.0 (https://github.com/rohan2621/fireguard_nexus; dev@fireguard.local)"}
    api_url = "https://commons.wikimedia.org/w/api.php"
    with httpx.Client(timeout=20.0, follow_redirects=True, headers=headers) as c:
        meta = c.get(
            api_url,
            params={"action": "query", "titles": file_title, "prop": "imageinfo", "iiprop": "url", "iiurlwidth": 640, "format": "json"},
        )
        meta.raise_for_status()
        pages = meta.json()["query"]["pages"]
        info = next(iter(pages.values()))["imageinfo"][0]
        img_url = info.get("thumburl") or info["url"]
        r = c.get(img_url)
        r.raise_for_status()
        dest.write_bytes(r.content)
        return r.content


async def test_ws() -> None:
    async with websockets.connect("ws://127.0.0.1:8000/api/v1/ws/live") as ws:
        await ws.send("ping")
        pong = await ws.recv()
        print(f"WS /api/v1/ws/live -> {pong}")


def main() -> None:
    fire_bytes = download_wikimedia(REAL_FIRE_TITLE, IMG_DIR / "real_wildfire.jpg")
    forest_bytes = download_wikimedia(REAL_FOREST_TITLE, IMG_DIR / "real_green_forest.jpg")
    print(f"Downloaded real_wildfire.jpg ({len(fire_bytes)} B) & real_green_forest.jpg ({len(forest_bytes)} B)")

    with httpx.Client(timeout=15.0) as c:
        # 1. UI & OpenAPI
        for path in ("/", "/satellite-cam", "/docs", "/openapi.json"):
            r = c.get(f"{BASE}{path}")
            assert r.status_code == 200, f"{path} failed: {r.status_code}"
        print("OK: /, /satellite-cam, /docs, /openapi.json")

        # 2. Health & Login
        h = c.get(f"{API}/health")
        assert h.status_code == 200
        print("HEALTH:", h.json())

        login = c.post(f"{API}/auth/login", json={"username": "admin", "password": "admin"})
        assert login.status_code == 200 and "access_token" in login.json()
        print("AUTH LOGIN: OK (role=", login.json()["role"], ")")

        # 3. Stats & Sites CRUD + Risk + History + Forecast
        stats = c.get(f"{API}/stats")
        assert stats.status_code == 200
        print("STATS:", stats.json())

        sites = c.get(f"{API}/sites")
        assert sites.status_code == 200 and len(sites.json()) >= 30
        print("SITES COUNT:", len(sites.json()))

        created = c.post(
            f"{API}/sites",
            json={"name": "Verify Test Site", "district": "Chitwan", "lat": 27.55, "lon": 84.33},
        )
        assert created.status_code == 201
        tmp_id = created.json()["id"]
        assert c.get(f"{API}/sites/{tmp_id}").status_code == 200
        assert c.patch(f"{API}/sites/{tmp_id}", json={"data_mode": "satellite"}).status_code == 200
        assert c.delete(f"{API}/sites/{tmp_id}").status_code == 204
        print("SITES CRUD (POST/GET/PATCH/DELETE): OK")

        risk = c.get(f"{API}/sites/site-chitwan-kasara/risk")
        assert risk.status_code == 200
        print("SITE RISK (rules-v1):", json.dumps(risk.json())[:180], "...")

        hist = c.get(f"{API}/sites/site-chitwan-kasara/history?hours=24")
        assert hist.status_code == 200
        fc = c.get(f"{API}/sites/site-chitwan-kasara/forecast")
        assert fc.status_code == 200
        print("HISTORY & FORECAST: OK")

        # 4. Devices & Telemetry
        devs = c.get(f"{API}/devices")
        assert devs.status_code == 200 and len(devs.json()) >= 11
        tel = c.post(
            f"{API}/telemetry",
            headers={"X-Device-Key": DEVICE_KEY},
            json={
                "device_id": "arduino-uno-exhibition",
                "temperature_c": 36.2,
                "humidity_pct": 25.0,
                "wind_speed_ms": 6.5,
                "smoke_raw": 490,
            },
        )
        assert tel.status_code == 200
        print("DEVICES & TELEMETRY:", tel.json())

        # 5. Spatial: Risk Grid, Hotspots, Spread Simulation
        assert c.get(f"{API}/risk/grid?bbox=84.30,27.52,84.36,27.58").status_code == 200
        assert c.get(f"{API}/hotspots?bbox=80.0,26.3,88.2,30.5").status_code == 200
        spread = c.post(
            f"{API}/simulate/spread",
            json={"lat": 27.5535, "lon": 84.3364, "wind_speed_ms": 8.0, "wind_dir_deg": 240, "humidity_pct": 25, "slope_deg": 18},
        )
        assert spread.status_code == 200 and len(spread.json()["polygons"]["features"]) == 3
        print("RISK GRID, HOTSPOTS, SPREAD SIM: OK")

        # 6. Real Image Vision Tests (/detect)
        d_forest = c.post(
            f"{API}/detect",
            data={"site_id": "site-chitwan-kasara", "camera_id": "verify-cam"},
            files={"file": ("real_green_forest.jpg", forest_bytes, "image/jpeg")},
        )
        assert d_forest.status_code == 200
        jf = d_forest.json()
        print("REAL GREEN FOREST DETECT:", {k: jf[k] for k in ("prediction", "is_real_fire", "is_real_model", "mock", "provider", "confidence", "confirmed")})
        assert jf["is_real_fire"] is False and jf["prediction"] == "NO_FIRE"
        assert jf["is_real_model"] is True and jf["provider"] == "yolov8"

        d_fire1 = c.post(
            f"{API}/detect",
            data={"site_id": "site-chitwan-kasara", "camera_id": "verify-cam"},
            files={"file": ("real_wildfire.jpg", fire_bytes, "image/jpeg")},
        )
        d_fire2 = c.post(
            f"{API}/detect",
            data={"site_id": "site-chitwan-kasara", "camera_id": "verify-cam"},
            files={"file": ("real_wildfire.jpg", fire_bytes, "image/jpeg")},
        )
        jf1, jf2 = d_fire1.json(), d_fire2.json()
        print("REAL WILDFIRE DETECT FRAME 1:", {k: jf1[k] for k in ("prediction", "is_real_fire", "is_real_model", "mock", "provider", "confidence", "confirmed", "consecutive_hits")})
        print("REAL WILDFIRE DETECT FRAME 2:", {k: jf2[k] for k in ("prediction", "is_real_fire", "is_real_model", "mock", "provider", "confidence", "confirmed", "consecutive_hits")})
        assert jf2["is_real_fire"] is True and jf2["prediction"] == "REAL_FIRE" and jf2["confirmed"] is True

        # 7. Exhibition 2-Stage Fusion & Demo Scenario & Alerts & Authorities
        fus = c.post(f"{API}/exhibition/evaluate?site_id=site-chitwan-kasara")
        assert fus.status_code == 200
        print("EXHIBITION 2-STAGE FUSION:", fus.json()["decision"])

        demo = c.post(f"{API}/demo/scenario", json={"site_id": "site-chitwan-sauraha", "scenario": "fire_detected"})
        assert demo.status_code == 200
        print("DEMO SCENARIO (fire_detected):", demo.json()["risk"]["level"], "alerts=", len(demo.json()["alerts_created"]))
        c.post(f"{API}/demo/scenario", json={"site_id": "site-chitwan-sauraha", "scenario": "reset"})

        auths = c.get(f"{API}/authorities")
        assert auths.status_code == 200 and len(auths.json()) >= 16
        alerts = c.get(f"{API}/alerts")
        assert alerts.status_code == 200 and len(alerts.json()) >= 1
        ack = c.post(f"{API}/alerts/{alerts.json()[0]['id']}/ack", json={"acked_by": "verify-script"})
        assert ack.status_code == 200 and ack.json()["status"] == "acked"
        print("AUTHORITIES & ALERTS & ACK: OK")

    asyncio.run(test_ws())
    print("\nALL ENDPOINTS AND REAL-IMAGE MODEL CHECKS PASSED!")


if __name__ == "__main__":
    main()
