# FireGuard Nexus Frontend

React 18 command center for FireGuard Nexus, built with TypeScript, Vite, TanStack Query, MapLibre, deck.gl, Tailwind CSS, and Zustand.

## Setup

```powershell
cd frontend
npm install
Copy-Item .env.example .env
npm run dev
```

Open http://localhost:5173.

## Demo and live modes

The default `.env.example` uses standalone mock data:

```dotenv
VITE_MOCK=true
VITE_API_URL=http://localhost:8000
VITE_DEVICE_KEY=fireguard-device-key-2026
```

To use the FastAPI backend:

```dotenv
VITE_MOCK=false
VITE_API_URL=http://localhost:8000
VITE_DEVICE_KEY=fireguard-device-key-2026
```

Restart Vite after changing environment variables. The Settings page and the automatic fallback banner can also switch the app between demo and live API behavior.

## Pages

- Command center and live map
- Sites and risk details
- Alerts and acknowledgements
- Devices and telemetry
- Spread simulation
- Streams and camera capture
- Authorities
- Settings
- Mobile PWA sensor page at `/phone`
- Guided demo at `/demo`

## Commands

```powershell
npm run dev      # Start the development server
npm run build    # Type-check and create a production build
npm run preview  # Preview the production build
```

