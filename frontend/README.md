# FireGuard Nexus — Web Command Center

React 18 + TypeScript + Vite + MapLibre GL JS + deck.gl command center for Nepal forest-fire early warning.

## Quick Setup

```bash
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173** (or **http://localhost:5173/phone** on a smartphone for the mobile PWA sensor node).

---

## Environment Variables (`.env`)

| Variable | Default | Description |
|---|---|---|
| `VITE_MOCK` | `true` | `true` runs 30 simulated Nepal sites + live mock WebSocket; `false` connects to the FastAPI backend |
| `VITE_API_URL` | `http://localhost:8000` | Base URL of the FastAPI backend (requests go to `${VITE_API_URL}/api/v1`) |
| `VITE_DEVICE_KEY` | `fireguard-device-key-2026` | `X-Device-Key` used by `/phone` telemetry posts |

---

## Switching Between Mock Mode and Real Backend

1. **Zero-code switch via `.env`**:
   - Set `VITE_MOCK=false` and `VITE_API_URL=http://localhost:8000` in `frontend/.env`, then restart `npm run dev`.
2. **In-app fallback & toggle**:
   - Navigate to **Settings** (`Connect to Live API` / `Switch to Mock Demo`).
   - If the backend becomes unreachable while `VITE_MOCK=false`, a top banner automatically offers **Switch to demo data**.
