# FireGuard Nexus — Architecture

## Data Flow

```
  [ESP32 / Phone Demo] ──POST /telemetry──► [IngestionAdapter (HTTP/MQTT)]
                                                       │
  [Open-Meteo + FIRMS] ──(10-min / 5-min fallback)─────┼──► [Repository (SQLite / PostGIS)]
                                                       │              │
  [Camera / Upload]    ──POST /detect──► [Detector] ───┘              ▼
                                                             [RiskModel.predict]
                                                                      │
                                                    ┌─────────────────┴─────────────────┐
                                                    ▼                                   ▼
                                          [WS /ws/live]                       [AlertService]
                                      (telemetry, risk_update,           (nearest 2 authorities,
                                       alert, detection)                  30m cooldown, hysteresis)
                                                                                        │
                                                                                        ▼
                                                                          [NotificationProvider]
                                                                        (LogProvider / Twilio / Sparrow)
```

## Core Seams & Why Each Exists

1. **`Repository` (`app/db/repository.py`)**: Abstracts persistence and spatial queries (`find_nearest_authorities`). Allows single-laptop SQLite + Haversine fallback today and PostgreSQL + PostGIS `ST_Distance` in production without changing any service or route.
2. **`RiskModel` (`app/services/risk.py`)**: Isolates risk scoring behind `RiskModel.predict(RiskInput) -> RiskPrediction`. Currently runs `RulesV1RiskModel` (`rules-v1`) with full factor explainability; can be swapped to a trained LightGBM/XGBoost model (`lgbm-nepal-v1`) without modifying ingestion or alerting.
3. **`NotificationProvider` (`app/services/notifications.py`)**: Decouples alert formatting/anti-spam from delivery transport (`send_sms`, `place_call`). `NOTIFY_PROVIDER` in `.env` selects `LogProvider` (`dry_run`), `TwilioProvider`, or `SparrowSmsProvider` with zero code changes elsewhere.
4. **`IngestionAdapter` (`app/services/ingestion.py`)**: Normalizes telemetry validation, device authentication, and risk re-evaluation across `HttpIngestionAdapter`, feature-flagged `MqttIngestionAdapter`, and future `LoraGatewayAdapter`.
5. **`Detector` (`app/services/vision.py`)**: Wraps YOLOv8 inference (`YoloDetector`) with honest mock fallback (`mock: true` when weights are absent) and 2-consecutive-frame confirmation to prevent false alarms from sunsets or single-frame artifacts.

## Honest Data Labelling
- **`source`**: `"sensor"` (live hardware), `"online"` (Open-Meteo / FIRMS), or `"stale"` (cached fallback when upstream APIs are unreachable).
- **`simulated: true`**: Flagged on all seeded/demo devices and `/demo/scenario` outputs.
- **`mock: true`**: Flagged on `/detect` responses when YOLO fire weights are not loaded.
- **NASA FIRMS latency**: FIRMS hotspots lag by 1–6+ hours due to satellite overpass schedules; they confirm active fires, while ground sensors and cameras provide the instant early-warning signal.
