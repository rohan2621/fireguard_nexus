# FireGuard Nexus — 5-Minute Exhibition Demo Script

## Setup Before Judges Arrive
1. Start the backend: `uvicorn app.main:app --host 0.0.0.0 --port 8000`
2. Open Swagger UI (`http://localhost:8000/docs`) and the frontend dashboard (connected to `ws://localhost:8000/api/v1/ws/live`).
3. Ensure `site-chitwan-sauraha` is in `"normal"` state:
   ```bash
   curl -X POST http://localhost:8000/api/v1/demo/scenario -H "Content-Type: application/json" -d "{\"site_id\":\"site-chitwan-sauraha\",\"scenario\":\"reset\"}"
   ```

---

## Live 5-Minute Walkthrough

### Minute 1 — National Overview ("Never Go Blind")
- Show `GET /api/v1/stats` and `GET /api/v1/sites` (30 sites across Nepal: Chitwan, Parsa, Bardiya, Shivapuri, Langtang, Annapurna, Sagarmatha).
- Point out `data_mode: "hybrid"` and `source: "sensor" | "online" | "stale"`. Explain that if an IoT node loses power or GSM signal for 5 minutes, FireGuard automatically falls back to Open-Meteo weather + NASA FIRMS.

### Minute 2 — Explainable Risk Scoring
- Call `GET /api/v1/sites/site-chitwan-sauraha/risk`.
- Highlight the `factors` array (`temperature_c`, `humidity_pct`, `wind_speed_ms`, `days_since_rain`, `soil_moisture`, `slope_deg`, `season_factor`) and `"model": "rules-v1"`.

### Minute 3 — Dry Wind Escalation (`/demo/scenario` -> `dry_wind`)
- Run:
  ```bash
  curl -X POST http://localhost:8000/api/v1/demo/scenario -H "Content-Type: application/json" -d "{\"site_id\":\"site-chitwan-sauraha\",\"scenario\":\"dry_wind\"}"
  ```
- Show the risk score jumping as hot, dry, windy conditions hit the Chitwan buffer zone.

### Minute 4 — Fire Detected & Bilingual Alerting (`/demo/scenario` -> `fire_detected`)
- Run:
  ```bash
  curl -X POST http://localhost:8000/api/v1/demo/scenario -H "Content-Type: application/json" -d "{\"site_id\":\"site-chitwan-sauraha\",\"scenario\":\"fire_detected\"}"
  ```
- Within 2 seconds, show:
  1. Risk overriding to `VERY_HIGH` / `EXTREME` (`confirmed_detection_override`).
  2. WebSocket `detection`, `risk_update`, and `alert` events arriving live.
  3. `GET /api/v1/alerts` showing the nearest 2 authorities matched with bilingual English + Nepali SMS text, Google Maps link, and `status: "dry_run"`.
- Show `POST /api/v1/simulate/spread` returning 30/60/120-minute wind-elongated GeoJSON polygons.

### Minute 5 — Acknowledge & Reset
- Acknowledge an alert with `POST /api/v1/alerts/{id}/ack` and reset with `scenario: "reset"`.

---

## Honest-Limitations Q&A (For Judges & Technical Reviewers)
- **Q: Are the 10 active sensor nodes real hardware in Chitwan today?**
  - **A:** No — they are clearly flagged `simulated: true` in `/api/v1/devices` and `/api/v1/telemetry`. The exact same `/api/v1/telemetry` endpoint accepts real ESP32 or phone-demo payloads.
- **Q: Is YOLOv8 running real fire weights?**
  - **A:** When `weights/fire_yolov8n.pt` is absent, `/api/v1/detect` runs in honest mock mode and returns `mock: true` in every response. Dropping trained weights in `weights/` enables real YOLOv8 inference with zero code changes, and 2-frame confirmation prevents false alarms.
- **Q: Why not rely solely on NASA FIRMS satellite hotspots?**
  - **A:** FIRMS VIIRS/MODIS hotspots lag by 1–6+ hours due to satellite overpass schedules. FIRMS confirms active fires; ground sensors and cameras provide the instant early-warning signal.
- **Q: Is the risk model ML-trained?**
  - **A:** Currently it is an explainable weighted model (`rules-v1`) behind the `RiskModel` interface. `scripts/train_baseline.py` and `docs/ROADMAP.md` document the exact path to swap in LightGBM/XGBoost.
