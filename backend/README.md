# FireGuard Nexus Backend

FastAPI backend for FireGuard Nexus. It provides REST and WebSocket APIs, SQLite or PostGIS persistence, hybrid risk scoring, telemetry ingestion, alerts, vision detection, and demonstration scheduling.

## Stack

- FastAPI and Uvicorn
- SQLAlchemy async models with SQLite or PostgreSQL/PostGIS
- Pydantic Settings and JWT authentication
- APScheduler background jobs
- Optional Redis cache
- YOLO/Kokoro optional local vision and voice services

## Setup

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

OpenAPI documentation is available at http://localhost:8000/docs.

## Docker

From the repository root:

```powershell
docker compose up --build
```

The API container uses PostgreSQL/PostGIS and Redis internally. SQLite is the default for local laptop demos.

## Environment

Start from `.env.example`. Important settings include:

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | SQLite async URL | Database connection |
| `USE_POSTGIS` | `false` | Enable PostGIS spatial behavior |
| `REDIS_URL` | `redis://localhost:6379/0` | Cache; memory fallback is supported |
| `DEVICE_API_KEY` | Exhibition key | Required for telemetry requests |
| `NOTIFY_PROVIDER` | `log` | Dry-run, Twilio, or Sparrow alerting |
| `VISION_PROVIDER` | `local` | Local, Roboflow, or Gemini vision |
| `DEMO_MODE` | `true` | Simulated telemetry scheduler |
| `JWT_SECRET` | Exhibition secret | Must be replaced in production |

## Tests

```powershell
.\.venv\Scripts\python.exe -m pytest -q
```

Tests use an isolated `test_fireguard.db` and disable the demo ticker.

## Main API groups

- `/api/v1/health`
- `/api/v1/auth`
- `/api/v1/sites`
- `/api/v1/telemetry`
- `/api/v1/devices`
- `/api/v1/risk/grid`
- `/api/v1/alerts`
- `/api/v1/authorities`
- `/api/v1/detect`
- `/api/v1/demo/scenario`
- `/api/v1/ws/live`

