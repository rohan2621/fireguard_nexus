# FireGuard Nexus

Forest-fire early-warning platform for Nepal monitoring **30+ sites** simultaneously with hybrid IoT sensor + online satellite/weather resilience, explainable risk scoring (`0–100`), fire spread simulation, and automated bilingual (English + Nepali) alerting.

## 3-Command Setup (Single-Laptop Exhibition Mode — Zero API Keys Required)

```bash
python -m venv .venv && .\.venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

*(On Linux/macOS replace `.\.venv\Scripts\activate` with `source .venv/bin/activate`. With Docker + PostGIS + Redis, simply run `docker compose up --build`.)*

OpenAPI interactive docs: **http://localhost:8000/docs**

---

## Environment Variables (`.env`)

| Variable | Default | Description |
|---|---|---|
| `DATABASE_URL` | `sqlite+aiosqlite:///./fireguard.db` | Async DB URL (`postgresql+asyncpg://...` in Docker) |
| `USE_POSTGIS` | `false` | Enable PostGIS spatial queries (`false` uses Haversine) |
| `REDIS_URL` | `redis://localhost:6379/0` | Redis cache URL (auto-falls back to in-memory TTL cache) |
| `DEVICE_API_KEY` | `fireguard-device-key-2026` | `X-Device-Key` header for `/api/v1/telemetry` |
| `NASA_FIRMS_MAP_KEY` | *(empty)* | Optional NASA FIRMS key (skips gracefully if empty) |
| `NOTIFY_PROVIDER` | `log` | `log` (`dry_run`), `twilio`, or `sparrow` |
| `YOLO_WEIGHTS_PATH` | `weights/fire_yolov8n.pt` | YOLOv8 fire weights (runs honest `mock: true` if missing) |
| `DEMO_MODE` | `true` | Enables 5-second simulated telemetry for 10 devices |
| `JWT_SECRET` | `fireguard-nexus-...` | JWT signing secret (`admin`/`admin` seeded) |

---

## ESP32 Telemetry Payload Example

```json
POST /api/v1/telemetry
Header: X-Device-Key: fireguard-device-key-2026

{
  "device_id": "sim-dev-01",
  "temperature_c": 34.2,
  "humidity_pct": 28.5,
  "wind_speed_ms": 6.4,
  "wind_dir_deg": 235.0,
  "battery_pct": 88.4,
  "lat": 27.5535,
  "lon": 84.3364
}
```

---

## API Reference (`curl` Examples, Base Path `/api/v1`)

```bash
# Health
curl http://localhost:8000/api/v1/health

# Auth Login (seeded admin/admin)
curl -X POST http://localhost:8000/api/v1/auth/login -H "Content-Type: application/json" -d "{\"username\":\"admin\",\"password\":\"admin\"}"

# Sites CRUD & Risk / History / Forecast
curl http://localhost:8000/api/v1/sites
curl -X POST http://localhost:8000/api/v1/sites -H "Content-Type: application/json" -d "{\"name\":\"Test Site\",\"district\":\"Chitwan\",\"lat\":27.55,\"lon\":84.33}"
curl http://localhost:8000/api/v1/sites/site-chitwan-kasara
curl -X PATCH http://localhost:8000/api/v1/sites/site-chitwan-kasara -H "Content-Type: application/json" -d "{\"data_mode\":\"hybrid\"}"
curl -X DELETE http://localhost:8000/api/v1/sites/site-chitwan-kasara
curl http://localhost:8000/api/v1/sites/site-chitwan-kasara/risk
curl "http://localhost:8000/api/v1/sites/site-chitwan-kasara/history?hours=24"
curl http://localhost:8000/api/v1/sites/site-chitwan-kasara/forecast

# Telemetry & Devices
curl -X POST http://localhost:8000/api/v1/telemetry -H "X-Device-Key: fireguard-device-key-2026" -H "Content-Type: application/json" -d "{\"device_id\":\"sim-dev-01\",\"temperature_c\":33.0,\"humidity_pct\":32.0,\"wind_speed_ms\":5.5}"
curl http://localhost:8000/api/v1/devices
curl -X POST http://localhost:8000/api/v1/devices -H "Content-Type: application/json" -d "{\"id\":\"esp32-node-99\",\"site_id\":\"site-chitwan-kasara\",\"name\":\"ESP32 Kasara\"}"

# Spatial Risk Grid, Hotspots, Fire Spread Simulation
curl "http://localhost:8000/api/v1/risk/grid?bbox=84.30,27.52,84.36,27.58"
curl "http://localhost:8000/api/v1/hotspots?bbox=80.0,26.3,88.2,30.5"
curl -X POST http://localhost:8000/api/v1/simulate/spread -H "Content-Type: application/json" -d "{\"lat\":27.5535,\"lon\":84.3364,\"wind_speed_ms\":8.0,\"wind_dir_deg\":240,\"humidity_pct\":25,\"slope_deg\":18}"

# Alerts & Authorities
curl "http://localhost:8000/api/v1/alerts?status=dry_run"
curl -X POST http://localhost:8000/api/v1/alerts/1/ack -H "Content-Type: application/json" -d "{\"acked_by\":\"ranger-1\"}"
curl http://localhost:8000/api/v1/authorities
curl -X POST http://localhost:8000/api/v1/authorities -H "Content-Type: application/json" -d "{\"name\":\"Chitwan Ward Post\",\"type\":\"ward_office\",\"phone\":\"+977-9800000099\",\"lat\":27.56,\"lon\":84.35,\"district\":\"Chitwan\"}"

# Vision Detection & Demo Scenario & Stats
curl -X POST http://localhost:8000/api/v1/detect -F "site_id=site-chitwan-kasara" -F "file=@fire.jpg"
curl -X POST http://localhost:8000/api/v1/demo/scenario -H "Content-Type: application/json" -d "{\"site_id\":\"site-chitwan-sauraha\",\"scenario\":\"fire_detected\"}"
curl http://localhost:8000/api/v1/stats
```
