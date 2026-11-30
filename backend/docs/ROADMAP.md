# FireGuard Nexus — Future Roadmap (A–F)

## A. Real Notifications (SMS & Voice Calls)
- **Files to touch**: `app/services/notifications.py`, `app/db/models.py`, `.env`
- **Steps**:
  1. Complete `SparrowSmsProvider.send_sms` using `httpx.AsyncClient` POST to `https://api.sparrowsms.com/v2/sms/` and `TwilioProvider` using Twilio REST API.
  2. Add a `verified` boolean + verification OTP flow on `Authority` so only confirmed ranger/fire-station contacts receive live alerts.
  3. Add delivery-receipt webhooks (`/api/v1/webhooks/twilio`, `/api/v1/webhooks/sparrow`) and retry queue for failed deliveries.
  4. Set `NOTIFY_PROVIDER=sparrow` or `twilio` in `.env`.

## B. Real Hardware (ESP32 + Solar + LoRaWAN)
- **Files to touch**: `app/services/ingestion.py`, `app/api/v1/telemetry.py`, firmware repo
- **Steps**:
  1. Build weatherproof IP65 ESP32 nodes with BME280/SHT31 (temp/humidity), anemometer, 18650 LiFePO4 + 5W solar panel, and 5-minute deep sleep (`POST /api/v1/telemetry` over GSM/SIM800L or Wi-Fi).
  2. For remote valleys without mobile coverage, deploy LoRaWAN nodes + ChirpStack/TTN gateway.
  3. Implement `LoraGatewayAdapter.ingest` in `app/services/ingestion.py` to decode CayenneLPP/binary payloads and forward to `HttpIngestionAdapter`.

## C. Better AI (LightGBM Risk + Fine-Tuned YOLO + Sentinel-2 NDVI)
- **Files to touch**: `scripts/train_baseline.py`, `app/services/risk.py`, `app/services/vision.py`
- **Steps**:
  1. Follow `scripts/train_baseline.py` to join historical NASA FIRMS hotspots (2018–2025) with Open-Meteo/ERA5-Land weather, SRTM slope, and Sentinel-2 NDVI vegetation dryness.
  2. Train LightGBM/XGBoost and implement `LightGbmRiskModel(RiskModel)` in `app/services/risk.py` (`model_name = "lgbm-nepal-v1"`).
  3. Fine-tune YOLOv8n on Nepal-specific forest smoke/fire imagery and drop weights at `weights/fire_yolov8n.pt` (automatically disables `mock: true`).

## D. More Data Sources (RTSP Camera Towers, Drones, Fuel Maps)
- **Files to touch**: `app/services/vision.py`, `app/services/scheduler.py`, `app/services/online_data.py`
- **Steps**:
  1. Add an RTSP frame-grabber worker (`cv2.VideoCapture` / `ffmpeg`) feeding `YoloDetector.detect` every 10 seconds per watchtower.
  2. Add drone orthomosaic/thermal upload support to `/api/v1/detect`.
  3. Integrate Landsat/Sentinel fuel-type rasters into `RulesV1RiskModel` / `LightGbmRiskModel`.

## E. Real Production Deployment
- **Files to touch**: `docker-compose.yml`, `app/api/deps.py`, `app/db/models.py`, `alembic/`
- **Steps**:
  1. Deploy on a Nepal-regional or Singapore cloud VPS behind Caddy/Nginx with HTTPS and `docker compose up -d`.
  2. Enforce RBAC (`admin`, `ranger`, `viewer`) on mutating endpoints using `get_current_user` in `app/api/deps.py`.
  3. Add district-level multi-tenancy, immutable audit logs, automated `pg_dump` backups, and Prometheus/Grafana monitoring.

## F. Ranger Mobile App (React Native)
- **Files to touch**: New `mobile/` repo (consumes existing `/api/v1` + `WS /api/v1/ws/live`)
- **Steps**:
  1. Connect React Native app to `/api/v1/auth/login`, `/api/v1/sites`, `/api/v1/alerts`, and `WS /api/v1/ws/live`.
  2. Support offline-cached maps, push notifications, one-tap `/alerts/{id}/ack`, and field photo upload to `/api/v1/detect`.
