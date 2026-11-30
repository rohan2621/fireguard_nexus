# FireGuard Nexus — Exhibition Pre-Flight Checklist

## 1. Environment & Fallback Verification
- [ ] Verify `frontend/.env` (`VITE_MOCK=true` for zero-dependency demo, or `VITE_MOCK=false` + `VITE_API_URL=http://localhost:8000` when running with the FastAPI backend).
- [ ] Confirm offline recovery: if the backend stops, click **Switch to demo data** on the top amber banner.
- [ ] Confirm `http://localhost:5173/phone` loads cleanly on a smartphone for the live camera + slider telemetry demo.

## 2. Projector & Display Settings
- [ ] Click the **Fullscreen** icon in the top bar for clutter-free projection.
- [ ] Keep **Dark Theme** active (`#0A0C10`) for maximum projector contrast on risk colors (`LOW #22C55E` → `EXTREME #DC2626`).
- [ ] Verify the **EN / ने** toggle works on navigation and KPI cards for bilingual judges.

## 3. Audio & Alert Demo
- [ ] Toggle the **Sound** icon (speaker) in the top bar ON so Web Speech announces `EXTREME` alerts aloud.
- [ ] Open `/simulation`, select **Chitwan Buffer Zone - Sauraha**, and test **Normal** → **Dry + Windy** → **Fire Detected** → **Reset** once before judges arrive.
- [ ] Keep a 30-second screen recording of the `Fire Detected` flow as an emergency backup if laptop GPU/network fails.
