# FireGuard Nexus

FireGuard Nexus is a forest-fire early-warning and response platform for Nepal. It combines IoT telemetry, satellite and weather data, explainable risk scoring, geospatial fire-spread simulation, bilingual alerts, and a React command center.

## Features

- 30+ seeded monitoring sites across Nepal
- Sensor, satellite, and hybrid risk modes
- 0-100 explainable risk engine with history and 48-hour forecasts
- Live WebSocket updates and simulated telemetry
- Fire detection workflows with image annotations
- SMS/call alert providers with dry-run demonstration mode
- Arduino Uno serial bridge and mobile PWA telemetry input
- Interactive MapLibre/deck.gl command center

## Repository layout

```text
fireguard_nexus/
├── backend/       FastAPI, SQLAlchemy, risk engine, alerts, vision, and scheduler
├── frontend/      React + TypeScript + Vite command center
├── docker-compose.yml
└── README.md
```

## Quick start

### Option A: Docker (PostGIS + Redis + API)

From the repository root:

```powershell
docker compose up --build
```

Then open:

- API documentation: http://localhost:8000/docs
- Health check: http://localhost:8000/api/v1/health
- Frontend: start separately with `npm run dev`

### Option B: Laptop demo without Docker

Backend:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Frontend:

```powershell
cd frontend
npm install
Copy-Item .env.example .env
npm run dev
```

Open http://localhost:5173. The default demo configuration uses no external API keys.

## Configuration

- Backend settings: `backend/.env.example`
- Frontend settings: `frontend/.env.example`
- Docker overrides database and Redis hosts internally; API defaults remain in [backend/app/config.py](backend/app/config.py)
- Never commit real secrets or API keys. `.env` files are ignored by Git.

## Verification

```powershell
# Backend
cd backend
.\.venv\Scripts\python.exe -m pytest -q

# Frontend
cd frontend
npm.cmd run build
```

## Documentation

- [Backend guide](backend/README.md)
- [Frontend guide](frontend/README.md)
- [Architecture](backend/docs/ARCHITECTURE.md)
- [Demo script](backend/docs/DEMO_SCRIPT.md)
- [Demo checklist](frontend/docs/DEMO_CHECKLIST.md)
- [Design system](frontend/docs/DESIGN_SYSTEM.md)
- [Roadmap](backend/docs/ROADMAP.md)

yoooo