# FireGuard Nexus

Forest-fire early-warning platform for Nepal, organized into clean `backend/` and `frontend/` directories under the `fireguard nexus/` root.

## Project Structure

```text
fireguard nexus/
├── backend/              # FastAPI, SQLAlchemy, Risk Engine, Alerts, Vision, Arduino Bridge
│   ├── app/
│   ├── arduino/          # Arduino Uno exhibition sketch (DHT11/22 + MQ-2)
│   ├── docs/             # ARCHITECTURE.md, ROADMAP.md, DEMO_SCRIPT.md
│   ├── scripts/          # arduino_serial_bridge.py, train_baseline.py
│   ├── tests/
│   └── README.md
├── frontend/             # React 18 + TypeScript + Vite + MapLibre + deck.gl Command Center
│   ├── src/
│   ├── docs/             # DESIGN_SYSTEM.md, ROADMAP.md, DEMO_CHECKLIST.md
│   └── README.md
└── docker-compose.yml    # Full PostGIS + Redis + API stack
```

## Quick Start (Exhibition Laptop Mode)

### 1. Backend (`backend/`)
```bash
cd backend
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

### 2. Frontend (`frontend/`)
```bash
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173** for the Command Center (or **http://localhost:5173/phone** on a smartphone).
