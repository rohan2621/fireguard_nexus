import React, { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  BatteryCharging,
  Camera,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Flame,
  Play,
  Radio,
  RotateCcw,
  ShieldAlert,
  Smartphone,
  Square,
  Thermometer,
  Upload,
  Usb,
  Wifi,
  Wind,
} from "lucide-react";
import { apiClient, API_BASE_URL } from "@/api/client";
import type { RiskLevel } from "@/api/types";
import { RiskBadge } from "@/components/ui/Primitives";
import { useAppStore } from "@/store/useAppStore";

function scoreToRiskLevel(score: number): RiskLevel {
  if (score >= 85) return "EXTREME";
  if (score >= 70) return "VERY_HIGH";
  if (score >= 50) return "HIGH";
  if (score >= 25) return "MODERATE";
  return "LOW";
}

function calculateRiskBreakdown(
  camConfPct: number,
  camConfirmed: boolean,
  tempC: number,
  humidityPct: number,
  smokeRaw: number
) {
  const camConf = Math.max(0, Math.min(1, camConfPct / 100));
  const cameraPts = camConfirmed ? 40 : Number(Math.min(40, camConf * 40).toFixed(1));
  const heatPts = Math.max(0, Math.min(20, (tempC - 22) * 1.15));
  const dryPts = Math.max(0, Math.min(10, (70 - humidityPct) * 0.22));
  const thermometerPts = Number(Math.min(30, heatPts + dryPts).toFixed(1));
  const smokePts = Number(Math.max(0, Math.min(30, (smokeRaw / 650) * 30)).toFixed(1));
  const score = Number(Math.min(100, cameraPts + thermometerPts + smokePts).toFixed(1));
  const level = scoreToRiskLevel(score);

  const cameraPositive = camConfirmed || camConf >= 0.35;
  const thermometerPositive = tempC >= 32 || (tempC >= 29 && humidityPct <= 45);
  const smokePositive = smokeRaw >= 300;
  const positives = Number(cameraPositive) + Number(thermometerPositive) + Number(smokePositive);

  return {
    score,
    level,
    cameraPts,
    thermometerPts,
    smokePts,
    cameraPositive,
    thermometerPositive,
    smokePositive,
    positives,
    decision:
      cameraPositive && (thermometerPositive || smokePositive)
        ? "CONFIRMED_FIRE_CALL_OFFICERS"
        : positives >= 1
          ? "ELEVATED_MONITORING"
          : "ALL_CLEAR",
  };
}

export function DemoPage() {
  const qc = useQueryClient();
  const addToast = useAppStore((s) => s.addToast);
  const siteId = "site-chitwan-kasara";

  const { data: readings, isError, error, refetch } = useQuery({
    queryKey: ["exhibition-readings", siteId],
    queryFn: () => apiClient.getExhibitionReadings(siteId),
    refetchInterval: 2000,
    retry: 1,
  });

  // Live laptop/browser camera streaming state
  const [camStreaming, setCamStreaming] = useState(false);
  const [camNote, setCamNote] = useState("Ready — connect phone /satellite-cam or start webcam");
  const [frameTick, setFrameTick] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Calculator / Arduino push controls
  const [mode, setMode] = useState<"live" | "manual">("live");
  const [manualCamPct, setManualCamPct] = useState(12);
  const [manualTempC, setManualTempC] = useState(26.5);
  const [manualHumidity, setManualHumidity] = useState(52);
  const [manualSmoke, setManualSmoke] = useState(120);
  const [busyPush, setBusyPush] = useState(false);
  const [busyEval, setBusyEval] = useState(false);
  const [evalResult, setEvalResult] = useState<string | null>(null);

  // Sync manual inputs when live readings arrive initially
  const hasSyncedOnce = useRef(false);
  useEffect(() => {
    if (readings && !hasSyncedOnce.current) {
      hasSyncedOnce.current = true;
      setManualCamPct(Math.round(readings.camera.confidence * 100));
      setManualTempC(readings.thermometer.temperature_c);
      setManualHumidity(readings.thermometer.humidity_pct);
      setManualSmoke(readings.smoke_detector.smoke_raw);
    }
  }, [readings]);

  // Capture webcam frames -> /api/v1/detect every 2s when camStreaming is ON
  useEffect(() => {
    if (!camStreaming) return;
    let stream: MediaStream | null = null;
    let timer: number | null = null;

    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: "environment" }, audio: false })
      .then((s) => {
        stream = s;
        if (videoRef.current) videoRef.current.srcObject = s;
        setCamNote("Streaming frames to Laptop AI (YOLOv8) every 2s...");
        timer = window.setInterval(() => {
          const v = videoRef.current;
          const c = canvasRef.current;
          if (!v || !c || !v.videoWidth) return;
          c.width = 480;
          c.height = 360;
          c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
          c.toBlob(
            async (blob) => {
              if (!blob) return;
              try {
                const res = await apiClient.detectFire(blob, siteId, "smartphone-satellite");
                setCamNote(
                  `${res.prediction ?? "SCANNED"} • ${(res.confidence * 100).toFixed(1)}% (${res.provider ?? "ai"})`
                );
                setFrameTick((t) => t + 1);
                refetch();
              } catch {
                // ignore transient upload errors
              }
            },
            "image/jpeg",
            0.8
          );
        }, 2000);
      })
      .catch(() => {
        setCamStreaming(false);
        addToast({ title: "Camera access denied or unavailable", level: "HIGH" });
      });

    return () => {
      if (timer) window.clearInterval(timer);
      stream?.getTracks().forEach((tr) => tr.stop());
    };
  }, [camStreaming, addToast, refetch]);

  const handleUploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await apiClient.detectFire(file, siteId, "smartphone-satellite");
      setCamNote(
        `Uploaded: ${res.prediction ?? "SCANNED"} • ${(res.confidence * 100).toFixed(1)}% (${res.provider ?? "ai"})`
      );
      setFrameTick((t) => t + 1);
      await refetch();
      addToast({
        title: `Camera AI: ${res.prediction ?? "Detected"}`,
        description: `Confidence ${(res.confidence * 100).toFixed(1)}%`,
        level: res.confirmed ? "EXTREME" : "INFO",
      });
    } finally {
      e.target.value = "";
    }
  };

  const pushSensorReading = async (temp: number, hum: number, smoke: number, label: string) => {
    setBusyPush(true);
    try {
      await apiClient.postTelemetry({
        device_id: "arduino-uno-exhibition",
        temperature_c: temp,
        humidity_pct: hum,
        wind_speed_ms: readings?.thermometer.wind_speed_ms ?? 4.5,
        smoke_raw: smoke,
      });
      setManualTempC(temp);
      setManualHumidity(hum);
      setManualSmoke(smoke);
      await refetch();
      await qc.invalidateQueries({ queryKey: ["sites"] });
      addToast({
        title: `Arduino Reading Pushed (${label})`,
        description: `Temp ${temp}°C • Humidity ${hum}% • MQ-2 ${smoke}`,
        level: temp >= 32 || smoke >= 300 ? "HIGH" : "INFO",
      });
    } finally {
      setBusyPush(false);
    }
  };

  const runFusionEvaluation = async () => {
    setBusyEval(true);
    try {
      const res = await apiClient.evaluateExhibition(siteId);
      setEvalResult(`${res.decision} (Alerts triggered: ${res.alerts_created.length})`);
      await refetch();
      await qc.invalidateQueries({ queryKey: ["alerts"] });
      await qc.invalidateQueries({ queryKey: ["sites"] });
      addToast({
        title: `Exhibition Fusion: ${res.decision}`,
        description: `${res.alerts_created.length} alert(s) dispatched`,
        level: res.alerts_created.length > 0 ? "EXTREME" : "INFO",
      });
    } finally {
      setBusyEval(false);
    }
  };

  const liveCalc = useMemo(() => {
    if (!readings) {
      return calculateRiskBreakdown(0, false, 26, 52, 0);
    }
    return {
      score: readings.calculated_risk.score,
      level: readings.calculated_risk.level,
      cameraPts: readings.calculated_risk.breakdown.camera_pts,
      thermometerPts: readings.calculated_risk.breakdown.thermometer_pts,
      smokePts: readings.calculated_risk.breakdown.smoke_pts,
      cameraPositive: readings.calculated_risk.consensus.camera_positive,
      thermometerPositive: readings.calculated_risk.consensus.thermometer_positive,
      smokePositive: readings.calculated_risk.consensus.smoke_positive,
      positives: readings.calculated_risk.consensus.positive_count,
      decision: readings.calculated_risk.consensus.decision,
    };
  }, [readings]);

  const manualCalc = useMemo(
    () => calculateRiskBreakdown(manualCamPct, manualCamPct >= 45, manualTempC, manualHumidity, manualSmoke),
    [manualCamPct, manualTempC, manualHumidity, manualSmoke]
  );

  const activeCalc = mode === "live" ? liveCalc : manualCalc;
  const activeTemp = mode === "live" ? (readings?.thermometer.temperature_c ?? 26) : manualTempC;
  const activeHum = mode === "live" ? (readings?.thermometer.humidity_pct ?? 52) : manualHumidity;
  const activeSmoke = mode === "live" ? (readings?.smoke_detector.smoke_raw ?? 0) : manualSmoke;
  const activeCamPct =
    mode === "live" ? Math.round((readings?.camera.confidence ?? 0) * 100) : manualCamPct;

  const camStatusLabel =
    mode === "live"
      ? (readings?.camera.prediction ?? "NO_FIRE")
      : manualCamPct >= 45
        ? "REAL_FIRE"
        : manualCamPct >= 35
          ? "SUSPECTED_FIRE"
          : "NO_FIRE";

  const frameImgUrl =
    readings?.camera.has_frame && readings.camera.frame_url
      ? `${API_BASE_URL}${readings.camera.frame_url}?t=${frameTick}&ts=${readings.camera.ts ?? ""}`
      : null;

  return (
    <div className="mx-auto max-w-6xl p-6 sm:p-8 space-y-6">
      {/* Backend error — no fake data, show real error */}
      {isError && (
        <div className="flex items-start gap-3 rounded-[6px] border border-red-400 bg-red-50 dark:bg-red-950/40 dark:border-red-700 p-4 text-sm">
          <span className="text-red-500 text-lg leading-none">⚠</span>
          <div>
            <p className="font-semibold text-red-700 dark:text-red-400">Backend Unavailable — No Sensor Data</p>
            <p className="text-red-600 dark:text-red-300 mt-0.5">
              {(error as Error)?.message ?? "Cannot reach backend at :8000."} Start the backend server and refresh.
            </p>
            <button
              type="button"
              onClick={() => refetch()}
              className="mt-2 text-xs font-semibold text-red-700 dark:text-red-400 underline underline-offset-2 hover:no-underline"
            >
              Retry now
            </button>
          </div>
        </div>
      )}
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-[4px] bg-accent text-white">
            <Cpu className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-fgtext">
              Exhibition Demo — IoT &amp; AI Sensor Monitor
            </h1>
            <p className="text-xs text-fgmuted">
              Live hardware readings &amp; combined risk calculation from Smartphone Camera, DHT11/22 Thermometer, and MQ-2 Smoke Detector.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-[4px] border border-fgborder bg-surface p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setMode("live")}
              className={`rounded-[3px] px-3 py-1.5 font-semibold transition-colors ${
                mode === "live" ? "bg-accent text-white" : "text-fgmuted hover:text-fgtext"
              }`}
            >
              Live Hardware
            </button>
            <button
              type="button"
              onClick={() => setMode("manual")}
              className={`rounded-[3px] px-3 py-1.5 font-semibold transition-colors ${
                mode === "manual" ? "bg-accent text-white" : "text-fgmuted hover:text-fgtext"
              }`}
            >
              Manual Risk Calculator
            </button>
          </div>
        </div>
      </div>

      {/* Circuit & Setup Architecture Strip (matching whiteboard diagram) */}
      <div className="rounded-[4px] border border-fgborder bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-fgmuted">
            Science Exhibition Circuit &amp; Data Flow
          </div>
          <div className="flex items-center gap-2 text-[11px] font-mono-num text-fgmuted">
            <BatteryCharging className="h-3.5 w-3.5 text-emerald-600" />
            <span>5V Power Supply (USB / Power Bank)</span>
            <span>•</span>
            <span className={readings?.thermometer.sensor_fresh ? "text-emerald-600 font-semibold" : "text-amber-600"}>
              {readings?.thermometer.sensor_fresh ? "ARDUINO USB ACTIVE" : "ARDUINO STANDBY"}
            </span>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-4">
          <div
            className={`rounded-[4px] border p-3 ${
              activeCalc.thermometerPositive
                ? "border-red-500/40 bg-red-500/5"
                : "border-fgborder bg-elevated/40"
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold text-fgtext">
              <span className="inline-flex items-center gap-1.5">
                <Thermometer className="h-3.5 w-3.5 text-accent" />
                DHT11 / DHT22
              </span>
              <span className="font-mono-num text-[10px] text-fgmuted">Data Pin</span>
            </div>
            <div className="mt-1 text-[11px] text-fgmuted">Detects heat spikes &amp; humidity</div>
          </div>

          <div
            className={`rounded-[4px] border p-3 ${
              activeCalc.smokePositive
                ? "border-red-500/40 bg-red-500/5"
                : "border-fgborder bg-elevated/40"
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold text-fgtext">
              <span className="inline-flex items-center gap-1.5">
                <Wind className="h-3.5 w-3.5 text-accent" />
                MQ-2 Smoke Detector
              </span>
              <span className="font-mono-num text-[10px] text-fgmuted">Analog A0</span>
            </div>
            <div className="mt-1 text-[11px] text-fgmuted">Detects smoke &amp; combustible gas</div>
          </div>

          <div className="rounded-[4px] border border-fgborder bg-elevated/40 p-3">
            <div className="flex items-center justify-between text-xs font-semibold text-fgtext">
              <span className="inline-flex items-center gap-1.5">
                <Usb className="h-3.5 w-3.5 text-sky-600" />
                Breadboard + Arduino Uno
              </span>
              <span className="font-mono-num text-[10px] text-fgmuted">USB Link</span>
            </div>
            <div className="mt-1 text-[11px] text-fgmuted">Streams DHT + MQ-2 to Laptop AI</div>
          </div>

          <div
            className={`rounded-[4px] border p-3 ${
              activeCalc.cameraPositive
                ? "border-red-500/40 bg-red-500/5"
                : "border-fgborder bg-elevated/40"
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold text-fgtext">
              <span className="inline-flex items-center gap-1.5">
                <Smartphone className="h-3.5 w-3.5 text-accent" />
                Smartphone Satellite Cam
              </span>
              <span className="font-mono-num text-[10px] text-fgmuted inline-flex items-center gap-1">
                <Wifi className="h-3 w-3" /> IP Cam
              </span>
            </div>
            <div className="mt-1 text-[11px] text-fgmuted">
              Sends image data to Laptop YOLOv8
            </div>
          </div>
        </div>
      </div>

      {/* Three Sensor Cards: Camera + Thermometer + Smoke Detector */}
      <div className="grid gap-5 lg:grid-cols-3">
        {/* 1. CAMERA (Smartphone / Simulated Satellite Cam) */}
        <div className="rounded-[4px] border border-fgborder bg-surface p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Camera className="h-4 w-4 text-accent" />
                <span className="text-xs font-semibold uppercase tracking-wider text-fgmuted">
                  1. Camera (Satellite AI)
                </span>
              </div>
              <span
                className={`rounded-[3px] border px-2 py-0.5 text-[10px] font-bold font-mono-num ${
                  camStatusLabel === "REAL_FIRE"
                    ? "border-red-500/40 bg-red-500/10 text-red-600"
                    : camStatusLabel === "SUSPECTED_FIRE"
                      ? "border-amber-500/40 bg-amber-500/10 text-amber-600"
                      : "border-emerald-500/40 bg-emerald-500/10 text-emerald-600"
                }`}
              >
                {camStatusLabel}
              </span>
            </div>

            <div className="flex items-baseline justify-between">
              <div className="text-3xl font-bold font-mono-num text-fgtext">
                {activeCamPct}%
              </div>
              <div className="text-[11px] font-mono-num text-fgmuted">
                {readings?.camera.mock ? "CV Fallback" : "YOLOv8"} • {readings?.camera.camera_id ?? "smartphone-satellite"}
              </div>
            </div>

            {/* Frame Preview or Live Video */}
            <div className="relative aspect-video w-full overflow-hidden rounded-[4px] border border-fgborder bg-elevated flex items-center justify-center">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={`h-full w-full object-cover ${camStreaming ? "block" : "hidden"}`}
              />
              {!camStreaming && frameImgUrl ? (
                <img
                  src={frameImgUrl}
                  alt="Latest YOLOv8 camera detection"
                  className="h-full w-full object-cover"
                />
              ) : null}
              {!camStreaming && !frameImgUrl ? (
                <div className="p-4 text-center text-[11px] text-fgmuted space-y-1">
                  <Smartphone className="h-6 w-6 mx-auto text-fgmuted/60" />
                  <div>No camera frame yet</div>
                  <div>Use Live Camera, Upload Photo, or Phone /satellite-cam</div>
                </div>
              ) : null}
            </div>
            <canvas ref={canvasRef} className="hidden" />
            <div className="text-[11px] font-mono-num text-fgmuted truncate">{camNote}</div>
          </div>

          <div className="flex flex-wrap gap-2 pt-2 border-t border-fgborder">
            <button
              type="button"
              onClick={() => setCamStreaming((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-[3px] px-3 py-1.5 text-xs font-semibold text-white ${
                camStreaming ? "bg-red-600 hover:bg-red-700" : "bg-accent hover:bg-accent-hover"
              }`}
            >
              {camStreaming ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {camStreaming ? "Stop Cam" : "Start Live Cam"}
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleUploadImage}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-[3px] border border-fgborder bg-elevated px-2.5 py-1.5 text-xs font-medium text-fgtext hover:border-accent/50"
            >
              <Upload className="h-3 w-3" />
              Test Frame
            </button>

            <a
              href={`${API_BASE_URL}/satellite-cam`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-[3px] border border-fgborder bg-elevated px-2.5 py-1.5 text-xs font-medium text-fgmuted hover:text-fgtext"
            >
              <ExternalLink className="h-3 w-3" />
              Phone Cam
            </a>
          </div>
        </div>

        {/* 2. THERMOMETER (DHT11 / DHT22) */}
        <div className="rounded-[4px] border border-fgborder bg-surface p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Thermometer className="h-4 w-4 text-accent" />
                <span className="text-xs font-semibold uppercase tracking-wider text-fgmuted">
                  2. Thermometer (DHT11/22)
                </span>
              </div>
              <span
                className={`rounded-[3px] border px-2 py-0.5 text-[10px] font-bold font-mono-num ${
                  activeTemp >= 32
                    ? "border-red-500/40 bg-red-500/10 text-red-600"
                    : activeTemp >= 29
                      ? "border-amber-500/40 bg-amber-500/10 text-amber-600"
                      : "border-emerald-500/40 bg-emerald-500/10 text-emerald-600"
                }`}
              >
                {activeTemp >= 32 ? "HEAT SPIKE" : activeTemp >= 29 ? "WARM" : "NORMAL"}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-[4px] border border-fgborder bg-elevated/60 p-3">
                <div className="text-[10px] uppercase tracking-wider text-fgmuted">Temperature</div>
                <div className="mt-1 text-2xl font-bold font-mono-num text-fgtext">
                  {activeTemp.toFixed(1)}°C
                </div>
                <div className="text-[10px] font-mono-num text-fgmuted mt-0.5">Spike ≥ 32.0°C</div>
              </div>

              <div className="rounded-[4px] border border-fgborder bg-elevated/60 p-3">
                <div className="text-[10px] uppercase tracking-wider text-fgmuted">Humidity</div>
                <div className="mt-1 text-2xl font-bold font-mono-num text-fgtext">
                  {activeHum.toFixed(0)}%
                </div>
                <div className="text-[10px] font-mono-num text-fgmuted mt-0.5">
                  {activeHum <= 45 ? "Dry Fuel Alert" : "Normal Moisture"}
                </div>
              </div>
            </div>

            {/* Heat meter */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px] text-fgmuted font-mono-num">
                <span>Thermal Intensity (15°C – 50°C)</span>
                <span>{Math.min(100, Math.max(0, ((activeTemp - 15) / 35) * 100)).toFixed(0)}%</span>
              </div>
              <div className="h-2.5 w-full rounded-[2px] bg-elevated overflow-hidden border border-fgborder">
                <div
                  className={`h-full transition-all duration-300 ${
                    activeTemp >= 32 ? "bg-red-500" : activeTemp >= 29 ? "bg-amber-500" : "bg-emerald-500"
                  }`}
                  style={{ width: `${Math.min(100, Math.max(4, ((activeTemp - 15) / 35) * 100))}%` }}
                />
              </div>
            </div>

            <div className="rounded-[4px] border border-fgborder bg-elevated/40 p-2.5 text-[11px] font-mono-num text-fgmuted flex items-center justify-between">
              <span>Node: {readings?.thermometer.device_id ?? "arduino-uno-exhibition"}</span>
              <span>{readings?.thermometer.sensor_fresh ? "LIVE" : "LAST SAVED"}</span>
            </div>
          </div>

          <div className="text-[11px] text-fgmuted border-t border-fgborder pt-2.5 flex items-center gap-1.5">
            <Radio className="h-3.5 w-3.5 text-sky-600" />
            <span>Reads DHT Data pin via Arduino Uno USB link</span>
          </div>
        </div>

        {/* 3. SMOKE DETECTOR (MQ-2 Analog Sensor) */}
        <div className="rounded-[4px] border border-fgborder bg-surface p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Flame className="h-4 w-4 text-accent" />
                <span className="text-xs font-semibold uppercase tracking-wider text-fgmuted">
                  3. Smoke Detector (MQ-2)
                </span>
              </div>
              <span
                className={`rounded-[3px] border px-2 py-0.5 text-[10px] font-bold font-mono-num ${
                  activeSmoke >= 400
                    ? "border-red-500/40 bg-red-500/10 text-red-600"
                    : activeSmoke >= 300
                      ? "border-amber-500/40 bg-amber-500/10 text-amber-600"
                      : "border-emerald-500/40 bg-emerald-500/10 text-emerald-600"
                }`}
              >
                {activeSmoke >= 400 ? "HEAVY SMOKE" : activeSmoke >= 300 ? "SMOKE DETECTED" : "CLEAN AIR"}
              </span>
            </div>

            <div className="rounded-[4px] border border-fgborder bg-elevated/60 p-3 flex items-baseline justify-between">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-fgmuted">
                  Analog Reading (A0)
                </div>
                <div className="mt-1 text-3xl font-bold font-mono-num text-fgtext">
                  {activeSmoke} <span className="text-xs font-normal text-fgmuted">/ 1023</span>
                </div>
              </div>
              <div className="text-right text-[11px] font-mono-num text-fgmuted">
                <div>Threshold: ≥ 300</div>
                <div>{((activeSmoke / 1023) * 100).toFixed(1)}% ADC</div>
              </div>
            </div>

            {/* Smoke gauge bar */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px] text-fgmuted font-mono-num">
                <span>MQ-2 Gas Concentration</span>
                <span>{activeSmoke >= 300 ? "POSITIVE" : "NEGATIVE"}</span>
              </div>
              <div className="h-2.5 w-full rounded-[2px] bg-elevated overflow-hidden border border-fgborder">
                <div
                  className={`h-full transition-all duration-300 ${
                    activeSmoke >= 400 ? "bg-red-500" : activeSmoke >= 300 ? "bg-amber-500" : "bg-emerald-500"
                  }`}
                  style={{ width: `${Math.min(100, Math.max(3, (activeSmoke / 1023) * 100))}%` }}
                />
              </div>
            </div>

            <div className="rounded-[4px] border border-fgborder bg-elevated/40 p-2.5 text-[11px] font-mono-num text-fgmuted flex items-center justify-between">
              <span>Node: {readings?.smoke_detector.device_id ?? "arduino-uno-exhibition"}</span>
              <span>5V Analog Pin</span>
            </div>
          </div>

          <div className="text-[11px] text-fgmuted border-t border-fgborder pt-2.5 flex items-center gap-1.5">
            <Activity className="h-3.5 w-3.5 text-accent" />
            <span>Detects smoke plumes from incense / matchstick demo</span>
          </div>
        </div>
      </div>

      {/* Risk Level Calculation & Interactive Hardware Push Panel */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Calculated Risk Engine Breakdown */}
        <div className="lg:col-span-7 rounded-[4px] border border-fgborder bg-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-fgmuted">
                Calculated Risk Level (Camera + Thermometer + Smoke Detector)
              </div>
              <div className="text-[11px] text-fgmuted mt-0.5">
                Mode: <b className="text-fgtext">{mode === "live" ? "Live Hardware" : "Manual What-If Calculator"}</b>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="text-3xl font-bold font-mono-num text-fgtext">
                {activeCalc.score}
                <span className="text-sm font-normal text-fgmuted"> / 100</span>
              </div>
              <RiskBadge level={activeCalc.level} />
            </div>
          </div>

          {/* Weighted Contribution Bars */}
          <div className="space-y-3 pt-1">
            {[
              {
                label: "Camera (Smartphone / YOLOv8)",
                pts: activeCalc.cameraPts,
                max: 40,
                ok: activeCalc.cameraPositive,
                detail: `${activeCamPct}% conf`,
              },
              {
                label: "Thermometer (DHT11 / DHT22 Heat + Dryness)",
                pts: activeCalc.thermometerPts,
                max: 30,
                ok: activeCalc.thermometerPositive,
                detail: `${activeTemp.toFixed(1)}°C / ${activeHum.toFixed(0)}% RH`,
              },
              {
                label: "Smoke Detector (MQ-2 Analog)",
                pts: activeCalc.smokePts,
                max: 30,
                ok: activeCalc.smokePositive,
                detail: `${activeSmoke} / 1023`,
              },
            ].map((row) => (
              <div key={row.label} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-fgtext flex items-center gap-2">
                    {row.label}
                    <span
                      className={`rounded-[2px] px-1.5 py-0.5 text-[10px] font-bold font-mono-num ${
                        row.ok ? "bg-red-500/15 text-red-600" : "bg-emerald-500/15 text-emerald-700"
                      }`}
                    >
                      {row.ok ? "TRIGGERED" : "CLEAR"}
                    </span>
                  </span>
                  <span className="font-mono-num text-fgmuted">
                    {row.detail} → <b className="text-fgtext">{row.pts} / {row.max} pts</b>
                  </span>
                </div>
                <div className="h-2 w-full rounded-[2px] bg-elevated border border-fgborder overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${row.ok ? "bg-accent" : "bg-sky-500"}`}
                    style={{ width: `${Math.min(100, (row.pts / row.max) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          {/* 3-Sensor Decision Banner & Evaluate Button */}
          <div className="rounded-[4px] border border-fgborder bg-elevated/50 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-fgtext">
                {activeCalc.decision === "CONFIRMED_FIRE_CALL_OFFICERS" ? (
                  <ShieldAlert className="h-4 w-4 text-red-600" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                )}
                <span>Decision: {activeCalc.decision}</span>
              </div>
              <div className="text-[11px] font-mono-num text-fgmuted">
                Sensors agreeing: {activeCalc.positives} / 3 (Camera: {activeCalc.cameraPositive ? "YES" : "NO"} · Thermometer: {activeCalc.thermometerPositive ? "YES" : "NO"} · Smoke: {activeCalc.smokePositive ? "YES" : "NO"})
              </div>
              {evalResult && (
                <div className="text-[11px] font-mono-num text-accent">{evalResult}</div>
              )}
            </div>

            <button
              type="button"
              disabled={busyEval}
              onClick={runFusionEvaluation}
              className="rounded-[3px] bg-accent px-3.5 py-2 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
            >
              {busyEval ? "Evaluating..." : "Run Fusion & Alert Officers"}
            </button>
          </div>
        </div>

        {/* Interactive Calculator / Arduino Push Controls */}
        <div className="lg:col-span-5 rounded-[4px] border border-fgborder bg-surface p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-fgmuted">
                Sensor Input &amp; Arduino Test Controls
              </div>
              <div className="text-[11px] text-fgmuted mt-0.5">
                Adjust sliders for Manual Calculator or push directly to Arduino node.
              </div>
            </div>
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <div className="flex justify-between font-mono-num mb-1">
                <span className="text-fgmuted">Camera Fire Confidence (Calculator)</span>
                <span className="font-semibold text-fgtext">{manualCamPct}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={manualCamPct}
                onChange={(e) => {
                  setMode("manual");
                  setManualCamPct(Number(e.target.value));
                }}
                className="w-full accent-[#FF5A1F]"
              />
            </div>

            <div>
              <div className="flex justify-between font-mono-num mb-1">
                <span className="text-fgmuted">Thermometer Temp (DHT11/22)</span>
                <span className="font-semibold text-fgtext">{manualTempC.toFixed(1)}°C</span>
              </div>
              <input
                type="range"
                min={15}
                max={55}
                step={0.5}
                value={manualTempC}
                onChange={(e) => setManualTempC(Number(e.target.value))}
                className="w-full accent-[#FF5A1F]"
              />
            </div>

            <div>
              <div className="flex justify-between font-mono-num mb-1">
                <span className="text-fgmuted">Humidity (DHT11/22)</span>
                <span className="font-semibold text-fgtext">{manualHumidity}%</span>
              </div>
              <input
                type="range"
                min={10}
                max={95}
                value={manualHumidity}
                onChange={(e) => setManualHumidity(Number(e.target.value))}
                className="w-full accent-[#FF5A1F]"
              />
            </div>

            <div>
              <div className="flex justify-between font-mono-num mb-1">
                <span className="text-fgmuted">Smoke Detector Analog (MQ-2)</span>
                <span className="font-semibold text-fgtext">{manualSmoke} / 1023</span>
              </div>
              <input
                type="range"
                min={0}
                max={1023}
                step={10}
                value={manualSmoke}
                onChange={(e) => setManualSmoke(Number(e.target.value))}
                className="w-full accent-[#FF5A1F]"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2 pt-2 border-t border-fgborder">
            <button
              type="button"
              disabled={busyPush}
              onClick={() => pushSensorReading(manualTempC, manualHumidity, manualSmoke, "Custom")}
              className="flex-1 rounded-[3px] bg-accent px-3 py-2 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
            >
              {busyPush ? "Sending..." : "Push Temp + Smoke to Backend"}
            </button>

            <button
              type="button"
              disabled={busyPush}
              onClick={() => pushSensorReading(39.0, 22.0, 620, "Fire Drill")}
              className="rounded-[3px] border border-red-500/40 bg-red-500/10 px-2.5 py-2 text-xs font-semibold text-red-600 hover:bg-red-500/20"
            >
              Heat + Smoke Spike
            </button>

            <button
              type="button"
              disabled={busyPush}
              onClick={() => pushSensorReading(25.0, 58.0, 105, "Normal")}
              className="inline-flex items-center gap-1 rounded-[3px] border border-fgborder bg-elevated px-2.5 py-2 text-xs font-medium text-fgtext hover:border-accent/50"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
