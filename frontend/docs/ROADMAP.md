# FireGuard Nexus Frontend — Future Roadmap (A–F)

## A. Real SMS / Voice Calls
- **Files to touch**: `src/pages/SettingsPage.tsx`, `src/pages/AlertsPage.tsx`, `src/api/types.ts`, `src/api/client.ts`
- **Steps**:
  1. Enable the disabled **Connect** buttons on the SMS and Phone Calls rows in `SettingsPage.tsx` and wire a credential/test modal.
  2. Add a verified-recipient confirmation flow on `AuthoritiesPage.tsx`.
  3. Surface carrier delivery receipts (Twilio/Sparrow webhook timestamps) inside `AlertsPage.tsx`.

## B. Real Hardware Onboarding & Telemetry History
- **Files to touch**: `src/pages/DevicesPage.tsx`, `src/api/types.ts`
- **Steps**:
  1. Replace the quick Add Device modal with a multi-step ESP32 + LoRaWAN onboarding wizard (CayenneLPP / DevEUI).
  2. Add battery voltage & RSSI signal history sparklines per device card.

## C. Better AI (Model Version & Comparison)
- **Files to touch**: `src/components/dashboard/SiteDrawer.tsx`, `src/pages/SimulationPage.tsx`
- **Steps**:
  1. The drawer already renders `risk.model` (`rules-v1`). Add a side-by-side `rules-v1` vs `lgbm-nepal-v1` comparison tab when ML weights are deployed.

## D. Camera Streams Page
- **Files to touch**: `src/App.tsx`, `src/components/layout/Sidebar.tsx`, new `src/pages/CamerasPage.tsx`
- **Steps**:
  1. Add a **Cameras** nav item showing live watchtower RTSP/WebRTC thumbnails with bounding-box overlays from `/api/v1/detect`.

## E. Real Deployment (RBAC, District Filter, Audit Log)
- **Files to touch**: `src/store/useAppStore.ts`, `src/components/layout/Sidebar.tsx`, `src/pages/SitesPage.tsx`, new `src/pages/AuditLogPage.tsx`
- **Steps**:
  1. Enforce `admin | ranger | viewer` permissions on create/edit/delete/ack controls.
  2. Add global district tenancy selector in `TopBar.tsx` and an immutable Audit Log table.

## F. Ranger Mobile App (React Native)
- **Files to share**: `src/api/types.ts`, `src/api/client.ts`, `src/api/wsClient.ts`
- **Steps**:
  1. Extract `frontend/src/api` into a shared workspace package (`@fireguard/api-client`) consumed by both the Vite web app and a React Native Expo mobile app.
