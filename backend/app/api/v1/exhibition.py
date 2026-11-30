"""Exhibition 2-stage fusion endpoint & self-contained Control Center + Phone Satellite Cam UI."""

from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import HTMLResponse

from app.api.deps import get_repo
from app.db.repository import Repository
from app.services.alerts import AlertService
from app.services.cache import get_cache
from app.services.websocket import ws_manager

api_router_exhibition = APIRouter(prefix="/exhibition", tags=["exhibition"])
ui_router = APIRouter(tags=["exhibition-ui"])


@api_router_exhibition.post("/evaluate")
async def evaluate_two_stage_fusion(
    site_id: str = Query(default="site-chitwan-kasara"),
    temp_spike_c: float = Query(default=32.0),
    smoke_threshold: int = Query(default=300),
    repo: Repository = Depends(get_repo),
) -> dict:
    """Two-stage science-exhibition verification:
    Stage 1 (Satellite/Smartphone Vision): Recent camera detection >= 0.60 confidence.
    Stage 2 (Ground Arduino Sensors): Recent telemetry shows heat spike OR MQ-2 smoke spike OR strong wind.
    Only when BOTH Stage 1 AND Stage 2 point toward fire does it confirm and alert nearest officers.
    """
    site = await repo.get_site(site_id)
    if not site:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found")

    recent_dets = await repo.get_recent_detections(site_id, minutes=5)
    latest_det = recent_dets[0] if recent_dets else None
    vision_positive = latest_det is not None and latest_det.confidence >= 0.6

    latest_tel = await repo.get_latest_telemetry(site_id, source="sensor")
    smoke_cache = await get_cache().get(f"smoke:{site_id}")
    smoke_raw = int(smoke_cache["smoke_raw"]) if smoke_cache and "smoke_raw" in smoke_cache else 0

    temp_c = latest_tel.temperature_c if latest_tel else 0.0
    wind_ms = latest_tel.wind_speed_ms if latest_tel else 0.0
    sensor_fresh = False
    if latest_tel is not None:
        ts = latest_tel.ts if latest_tel.ts.tzinfo else latest_tel.ts.replace(tzinfo=timezone.utc)
        sensor_fresh = (datetime.now(timezone.utc) - ts) <= timedelta(minutes=5)

    sensor_positive = sensor_fresh and (
        temp_c >= temp_spike_c or smoke_raw >= smoke_threshold or (wind_ms >= 6.0 and temp_c >= 29.0)
    )

    confirmed = vision_positive and sensor_positive
    alerts_created = []
    if confirmed:
        site.current_risk_score = max(site.current_risk_score, 92.0)
        site.current_risk_level = "EXTREME"
        await repo.update_site(site)
        alerts = await AlertService(repo).evaluate_and_dispatch(
            site, "EXTREME", site.current_risk_score, confirmed_detection=True, force_bypass_cooldown=True
        )
        alerts_created = [
            {"id": a.id, "channel": a.channel, "recipient": a.recipient, "status": a.status} for a in alerts
        ]
        for a in alerts:
            await ws_manager.broadcast(
                "alert",
                site.id,
                {"alert_id": a.id, "channel": a.channel, "recipient": a.recipient, "status": a.status, "risk_level": a.risk_level},
            )

    return {
        "site_id": site_id,
        "stage1_vision": {
            "detected": vision_positive,
            "confidence": latest_det.confidence if latest_det else 0.0,
            "mock": latest_det.mock if latest_det else True,
        },
        "stage2_iot_sensors": {
            "confirmed": sensor_positive,
            "temperature_c": temp_c,
            "smoke_raw": smoke_raw,
            "wind_speed_ms": wind_ms,
            "sensor_fresh": sensor_fresh,
        },
        "decision": "CONFIRMED_FIRE_CALL_OFFICERS" if confirmed else "MONITORING_NOT_BOTH_CONFIRMED",
        "alerts_created": alerts_created,
    }


DASHBOARD_HTML = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>FireGuard Nexus — Science Exhibition Control Center</title>
<style>
  body { font-family: system-ui, sans-serif; background:#0f172a; color:#f1f5f9; margin:0; padding:20px; }
  h1 { margin:0 0 6px; color:#f97316; }
  .sub { color:#94a3b8; margin-bottom:18px; }
  .grid { display:grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap:16px; }
  .card { background:#1e293b; border:1px solid #334155; border-radius:12px; padding:16px; }
  .metric { font-size:28px; font-weight:700; margin:6px 0; }
  .badge { display:inline-block; padding:4px 10px; border-radius:999px; font-size:12px; font-weight:700; }
  .ok { background:#14532d; color:#86efac; }
  .warn { background:#7c2d12; color:#fdba74; }
  .danger { background:#7f1d1d; color:#fca5a5; }
  button { background:#ea580c; color:#fff; border:none; border-radius:8px; padding:10px 14px; font-weight:600; cursor:pointer; margin:4px 4px 0 0; }
  button.sec { background:#334155; }
  pre { background:#020617; padding:10px; border-radius:8px; max-height:200px; overflow:auto; font-size:12px; }
  a { color:#38bdf8; }
</style>
</head>
<body>
  <h1>FireGuard Nexus — Live Exhibition Control Center</h1>
  <div class="sub">
    Target Site: <b>site-chitwan-kasara</b> |
    Open <a href="/satellite-cam" target="_blank">/satellite-cam</a> on your overhead Smartphone |
    <a href="/docs" target="_blank">API Docs</a>
  </div>
  <div class="grid">
    <div class="card">
      <h3>Stage 1: Overhead Phone ("Satellite") AI</h3>
      <div id="visionStatus" class="badge ok">WAITING FOR FRAME</div>
      <div class="metric" id="visionConf">--</div>
      <div id="visionNote" style="color:#94a3b8;font-size:13px;">Stream from /satellite-cam or upload candle frame</div>
    </div>
    <div class="card">
      <h3>Stage 2: Ground Arduino IoT Sensors</h3>
      <div id="sensorStatus" class="badge ok">LISTENING</div>
      <div class="metric" id="sensorRead">Temp: -- °C | Smoke: --</div>
      <div id="sensorSub" style="color:#94a3b8;font-size:13px;">Humidity: --% | Wind: -- m/s</div>
    </div>
    <div class="card">
      <h3>Stage 3: Fusion Risk & Officer Dispatch</h3>
      <div id="riskBadge" class="badge ok">LOW</div>
      <div class="metric" id="riskScore">-- / 100</div>
      <button onclick="evaluateFusion()">Run 2-Stage Fusion Check</button>
      <button class="sec" onclick="triggerDemo('fire_detected')">Demo Fire</button>
      <button class="sec" onclick="triggerDemo('reset')">Reset</button>
    </div>
  </div>
  <div class="card" style="margin-top:16px;">
    <h3>Live Event & Officer Call Log (Browser speaks alerts aloud for judges)</h3>
    <pre id="log"></pre>
  </div>
<script>
const logEl = document.getElementById('log');
function addLog(msg) {
  logEl.textContent = `[${new Date().toLocaleTimeString()}] ${msg}\n` + logEl.textContent;
}
function speakAlert(text) {
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  }
}
const proto = location.protocol === 'https:' ? 'wss' : 'ws';
const ws = new WebSocket(`${proto}://${location.host}/api/v1/ws/live`);
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.type === 'telemetry' && msg.site_id === 'site-chitwan-kasara') {
    const d = msg.data;
    document.getElementById('sensorRead').textContent = `Temp: ${d.temperature_c} °C | Smoke: ${d.smoke_raw ?? '--'}`;
    document.getElementById('sensorSub').textContent = `Humidity: ${d.humidity_pct}% | Wind: ${d.wind_speed_ms} m/s`;
    const hot = d.temperature_c >= 32 || (d.smoke_raw && d.smoke_raw >= 300);
    const b = document.getElementById('sensorStatus');
    b.textContent = hot ? 'SPIKE DETECTED' : 'NORMAL';
    b.className = 'badge ' + (hot ? 'danger' : 'ok');
    addLog(`Sensor (${msg.site_id}): T=${d.temperature_c}C Smoke=${d.smoke_raw ?? 'n/a'}`);
  }
  if (msg.type === 'detection') {
    const d = msg.data;
    document.getElementById('visionConf').textContent = `Conf: ${(d.confidence*100).toFixed(0)}%`;
    const b = document.getElementById('visionStatus');
    b.textContent = d.confirmed ? 'FIRE CONFIRMED' : (d.confidence >= 0.6 ? 'CANDIDATE FRAME' : 'CLEAR');
    b.className = 'badge ' + (d.confirmed ? 'danger' : (d.confidence >= 0.6 ? 'warn' : 'ok'));
    addLog(`Vision: conf=${d.confidence} confirmed=${d.confirmed} mock=${d.mock}`);
  }
  if (msg.type === 'risk_update' && msg.site_id === 'site-chitwan-kasara') {
    document.getElementById('riskScore').textContent = `${msg.data.score} / 100`;
    const b = document.getElementById('riskBadge');
    b.textContent = msg.data.level;
    b.className = 'badge ' + (msg.data.score >= 70 ? 'danger' : (msg.data.score >= 50 ? 'warn' : 'ok'));
  }
  if (msg.type === 'alert') {
    const txt = `Emergency! ${msg.data.risk_level} fire alert! Calling ${msg.data.recipient}`;
    addLog(`ALERT [${msg.data.channel}] -> ${msg.data.recipient} (${msg.data.status})`);
    speakAlert(txt);
  }
};
async function evaluateFusion() {
  const r = await fetch('/api/v1/exhibition/evaluate?site_id=site-chitwan-kasara', {method:'POST'});
  const j = await r.json();
  addLog('2-Stage Fusion: ' + j.decision + ' | alerts=' + j.alerts_created.length);
  if (j.alerts_created.length) speakAlert('Confirmed forest fire! Calling nearest forest officer.');
}
async function triggerDemo(scenario) {
  const r = await fetch('/api/v1/demo/scenario', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({site_id:'site-chitwan-kasara', scenario})
  });
  const j = await r.json();
  addLog(`Demo ${scenario}: score=${j.risk.score} (${j.risk.level})`);
}
</script>
</body>
</html>
"""

SATELLITE_CAM_HTML = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>FireGuard Smartphone Satellite Camera</title>
<style>
  body { font-family: system-ui, sans-serif; background:#020617; color:#f8fafc; margin:0; padding:16px; text-align:center; }
  video { width:100%; max-width:440px; border-radius:12px; border:2px solid #334155; background:#000; }
  button { background:#ea580c; color:#fff; border:none; border-radius:10px; padding:12px 20px; font-size:16px; font-weight:700; margin:10px 4px; }
  #status { margin-top:10px; font-size:14px; color:#cbd5e1; }
</style>
</head>
<body>
  <h2>Simulated Satellite Overhead Camera</h2>
  <video id="vid" autoplay playsinline muted></video><br/>
  <button onclick="startCam()">Start Satellite Feed</button>
  <div id="status">Tap Start to stream overhead frames every 2s to Laptop AI.</div>
  <canvas id="cvs" width="480" height="360" style="display:none;"></canvas>
<script>
let timer = null;
async function startCam() {
  const stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: 'environment'}, audio: false});
  document.getElementById('vid').srcObject = stream;
  if (timer) clearInterval(timer);
  timer = setInterval(captureAndSend, 2000);
  document.getElementById('status').textContent = 'Streaming to FireGuard Nexus Laptop...';
}
async function captureAndSend() {
  const v = document.getElementById('vid');
  if (!v.videoWidth) return;
  const c = document.getElementById('cvs');
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  c.toBlob(async (blob) => {
    const fd = new FormData();
    fd.append('site_id', 'site-chitwan-kasara');
    fd.append('camera_id', 'smartphone-satellite');
    fd.append('file', blob, 'sat.jpg');
    const r = await fetch('/api/v1/detect', {method:'POST', body: fd});
    const j = await r.json();
    document.getElementById('status').textContent =
      `Sent | conf=${j.confidence} | confirmed=${j.confirmed} | provider=${j.mock ? 'mock_flame_cv' : 'ai'}`;
  }, 'image/jpeg', 0.8);
}
</script>
</body>
</html>
"""


@ui_router.get("/", response_class=HTMLResponse, include_in_schema=False)
async def exhibition_dashboard() -> str:
    return DASHBOARD_HTML


@ui_router.get("/satellite-cam", response_class=HTMLResponse, include_in_schema=False)
async def satellite_cam_page() -> str:
    return SATELLITE_CAM_HTML
