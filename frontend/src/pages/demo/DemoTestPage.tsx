import React, { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Camera,
  ExternalLink,
  FlaskConical,
  Lock,
  MapPin,
  MessageSquare,
  Play,
  RotateCcw,
  Smartphone,
  Square,
  Upload,
  Usb,
} from "lucide-react";
import { apiClient, API_BASE_URL } from "@/api/client";
import type {
  DemoTestSimResult,
  DetectionBox,
  ExhibitionReadings,
  Site,
  UsbPhoneStatus,
} from "@/api/types";
import { TestImpactModal } from "@/components/demo/TestImpactModal";
import { useAppStore } from "@/store/useAppStore";

interface Props {
  siteId: string;
  sites: Site[];
  readings?: ExhibitionReadings;
  usbPhone?: UsbPhoneStatus;
  onSelectSite?: (siteId: string) => void;
  onRefreshAll?: () => void;
}

type TestPresetKey = "mild_spark" | "active_fire" | "extreme_wildfire";

const TEST_PRESETS: Record<
  TestPresetKey,
  {
    label: string;
    desc: string;
    camera_conf: number;
    temperature_c: number;
    humidity_pct: number;
    wind_speed_ms: number;
    smoke_raw: number;
  }
> = {
  mild_spark: {
    label: "Early Spark / Spot Fire",
    desc: "Low spread, early smoke plume",
    camera_conf: 0.55,
    temperature_c: 33.5,
    humidity_pct: 48,
    wind_speed_ms: 2.5,
    smoke_raw: 280,
  },
  active_fire: {
    label: "Active Forest Fire",
    desc: "Confirmed flame + hot dry wind",
    camera_conf: 0.85,
    temperature_c: 39.5,
    humidity_pct: 28,
    wind_speed_ms: 7.2,
    smoke_raw: 520,
  },
  extreme_wildfire: {
    label: "Extreme Wildfire Front",
    desc: "High wind crown fire outbreak",
    camera_conf: 0.94,
    temperature_c: 46.0,
    humidity_pct: 18,
    wind_speed_ms: 12.5,
    smoke_raw: 810,
  },
};

export function DemoTestPage({
  siteId,
  sites,
  readings,
  usbPhone,
  onSelectSite,
  onRefreshAll,
}: Props) {
  const qc = useQueryClient();
  const addToast = useAppStore((s) => s.addToast);

  // Prefixed demo location & environmental parameters (used live when camera sees fire)
  const [testSiteId, setTestSiteId] = useState(siteId);
  const [preset, setPreset] = useState<TestPresetKey>("active_fire");
  const [prefixLockEnabled, setPrefixLockEnabled] = useState(true);
  const [cameraConfPct, setCameraConfPct] = useState(85);
  const [tempC, setTempC] = useState(39.5);
  const [humidityPct, setHumidityPct] = useState(28);
  const [windMs, setWindMs] = useState(7.2);
  const [smokeRaw, setSmokeRaw] = useState(520);

  // Streaming & popup state
  const [testStreaming, setTestStreaming] = useState(false);
  const [streamNote, setStreamNote] = useState(
    "Open Mobile /satellite-cam or start Test Stream below — prefixed values auto-apply on flame."
  );
  const [frameTick, setFrameTick] = useState(0);
  const [displayFrameUrl, setDisplayFrameUrl] = useState<string | null>(null);
  const [liveDetections, setLiveDetections] = useState<{
    boxes: DetectionBox[];
    frameWidth: number;
    frameHeight: number;
    confirmed: boolean;
  } | null>(null);

  const [autoPopupOnFlame, setAutoPopupOnFlame] = useState(true);
  const [allowSmsOption, setAllowSmsOption] = useState(false);
  const [uploadedPreviewUrl, setUploadedPreviewUrl] = useState<string | null>(null);
  const [busyUsb, setBusyUsb] = useState(false);

  const [busySim, setBusySim] = useState(false);
  const [simResult, setSimResult] = useState<DemoTestSimResult | null>(null);
  const [popupOpen, setPopupOpen] = useState(false);
  const [popupImageUrl, setPopupImageUrl] = useState<string | null>(null);
  const [soundTriggerKey, setSoundTriggerKey] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const phoneCamInputRef = useRef<HTMLInputElement | null>(null);
  const testSiteRef = useRef(testSiteId);
  testSiteRef.current = testSiteId;
  const streamSiteRef = useRef(siteId);
  streamSiteRef.current = siteId;

  const handledCamTsRef = useRef<string | null>(readings?.camera?.ts ?? null);
  const lastPopupAtRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      if (uploadedPreviewUrl) URL.revokeObjectURL(uploadedPreviewUrl);
    };
  }, [uploadedPreviewUrl]);

  const cam = readings?.camera;
  const rawFrameUrl =
    cam?.has_frame && cam.frame_url
      ? `${API_BASE_URL}${cam.frame_url}?t=${frameTick}&ts=${cam.ts ?? ""}`
      : null;

  useEffect(() => {
    if (!rawFrameUrl) {
      setDisplayFrameUrl(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (!cancelled) setDisplayFrameUrl(rawFrameUrl);
    };
    img.src = rawFrameUrl;
    return () => {
      cancelled = true;
    };
  }, [rawFrameUrl]);

  const applyPreset = (key: TestPresetKey) => {
    const p = TEST_PRESETS[key];
    setPreset(key);
    setCameraConfPct(Math.round(p.camera_conf * 100));
    setTempC(p.temperature_c);
    setHumidityPct(p.humidity_pct);
    setWindMs(p.wind_speed_ms);
    setSmokeRaw(p.smoke_raw);
  };

  const captureActiveStreamImg = React.useCallback((): string | null => {
    const v = videoRef.current;
    if (testStreaming && v && v.videoWidth > 0) {
      const sc = document.createElement("canvas");
      sc.width = 480;
      sc.height = Math.max(270, Math.round((480 * v.videoHeight) / v.videoWidth));
      sc.getContext("2d")?.drawImage(v, 0, 0, sc.width, sc.height);
      return sc.toDataURL("image/jpeg", 0.85);
    }
    return uploadedPreviewUrl || displayFrameUrl;
  }, [testStreaming, uploadedPreviewUrl, displayFrameUrl]);

  const runTestSimulation = React.useCallback(
    async (opts?: { confOverride?: number; imageOverride?: string | null }) => {
      setBusySim(true);
      try {
        const effConf =
          prefixLockEnabled
            ? Math.max(cameraConfPct / 100, opts?.confOverride ?? 0)
            : (opts?.confOverride ?? cameraConfPct / 100);
        const res = await apiClient.runDemoTestSimulation({
          site_id: testSiteId,
          scenario: preset,
          camera_conf: Math.min(1, Math.max(0, effConf)),
          temperature_c: tempC,
          humidity_pct: humidityPct,
          wind_speed_ms: windMs,
          wind_dir_deg: 225,
          smoke_raw: smokeRaw,
        });
        const img = opts?.imageOverride !== undefined ? opts.imageOverride : captureActiveStreamImg();
        setPopupImageUrl(img);
        setSimResult(res);
        setPopupOpen(true);
        setSoundTriggerKey((k) => k + 1);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Test simulation failed";
        addToast({ title: "Simulation Error", description: msg, level: "HIGH" });
      } finally {
        setBusySim(false);
      }
    },
    [
      prefixLockEnabled,
      cameraConfPct,
      testSiteId,
      preset,
      tempC,
      humidityPct,
      windMs,
      smokeRaw,
      captureActiveStreamImg,
      addToast,
    ]
  );

  const runTestRef = useRef(runTestSimulation);
  runTestRef.current = runTestSimulation;
  const popupOpenRef = useRef(popupOpen);
  popupOpenRef.current = popupOpen;
  const autoPopupRef = useRef(autoPopupOnFlame);
  autoPopupRef.current = autoPopupOnFlame;

  const maybeAutoTriggerPopup = React.useCallback(
    (conf: number, dedupeKey: string, imageOverride?: string | null) => {
      if (handledCamTsRef.current === dedupeKey) return;
      handledCamTsRef.current = dedupeKey;
      if (!autoPopupRef.current || popupOpenRef.current) return;
      const now = Date.now();
      if (now - lastPopupAtRef.current < 5000) return;
      lastPopupAtRef.current = now;
      void runTestRef.current({ confOverride: conf, imageOverride });
    },
    []
  );

  // Live Test Webcam Stream Effect
  useEffect(() => {
    if (!testStreaming) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer: number | null = null;
    let inFlight = false;

    if (!navigator.mediaDevices?.getUserMedia) {
      setTestStreaming(false);
      setStreamNote("Live camera requires HTTPS or http://localhost. Use USB Phone /satellite-cam or Take Photo.");
      addToast({
        title: "Live camera blocked on insecure HTTP URL",
        description: "Open via localhost (USB) or use Take Photo / Open Mobile Camera (USB).",
        level: "HIGH",
      });
      return;
    }

    const openCam = async (): Promise<MediaStream> => {
      const attempts: MediaStreamConstraints[] = [
        { video: { facingMode: { ideal: "environment" }, width: { ideal: 640 }, height: { ideal: 480 } }, audio: false },
        { video: true, audio: false },
      ];
      let lastErr: unknown = null;
      for (const c of attempts) {
        try {
          return await navigator.mediaDevices.getUserMedia(c);
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr;
    };

    openCam()
      .then(async (s) => {
        if (cancelled) {
          s.getTracks().forEach((tr) => tr.stop());
          return;
        }
        stream = s;
        const v = videoRef.current;
        if (v) {
          v.srcObject = s;
          v.onloadedmetadata = () => {
            v.play().catch(() => {});
          };
          await v.play().catch(() => {});
        }
        setStreamNote("Test stream active — scanning every 2s with prefixed scenario values (No SMS)...");

        const sendFrame = () => {
          if (cancelled || inFlight) return;
          const vid = videoRef.current;
          const c = canvasRef.current;
          if (!vid || !c || !vid.videoWidth || !vid.videoHeight) return;
          inFlight = true;
          c.width = 480;
          c.height = Math.max(240, Math.round((480 * vid.videoHeight) / vid.videoWidth));
          c.getContext("2d")?.drawImage(vid, 0, 0, c.width, c.height);
          const snapDataUrl = c.toDataURL("image/jpeg", 0.85);
          c.toBlob(
            async (blob) => {
              if (!blob || cancelled) {
                inFlight = false;
                return;
              }
              try {
                const activeSite = streamSiteRef.current;
                const res = await apiClient.detectFire(blob, activeSite, "demo-test-stream");
                if (cancelled) return;
                setLiveDetections({
                  boxes: res.boxes ?? [],
                  frameWidth: res.frame_width ?? c.width,
                  frameHeight: res.frame_height ?? c.height,
                  confirmed: res.confirmed,
                });
                setStreamNote(
                  `Test Stream: ${res.prediction ?? "SCANNED"} • ${(res.confidence * 100).toFixed(1)}% (${res.provider ?? "ai"})`
                );
                setFrameTick((t) => t + 1);
                qc.invalidateQueries({ queryKey: ["exhibition-readings", activeSite] });
                if (
                  res.confirmed ||
                  res.is_real_fire ||
                  res.prediction === "REAL_FIRE" ||
                  res.prediction === "SUSPECTED_FIRE"
                ) {
                  maybeAutoTriggerPopup(res.confidence, `det-${res.detection_id}`, snapDataUrl);
                }
              } catch (err) {
                if (!cancelled) {
                  setStreamNote(err instanceof Error ? `Frame error: ${err.message}` : "Transient frame error");
                }
              } finally {
                inFlight = false;
              }
            },
            "image/jpeg",
            0.8
          );
        };

        timer = window.setInterval(sendFrame, 2000);
        window.setTimeout(sendFrame, 350);
      })
      .catch((err) => {
        if (!cancelled) {
          setTestStreaming(false);
          const msg = err?.message || "Camera access denied or unavailable";
          setStreamNote(msg);
          addToast({ title: "Test Stream Camera Error", description: msg, level: "HIGH" });
        }
      });

    return () => {
      cancelled = true;
      if (timer) window.clearInterval(timer);
      stream?.getTracks().forEach((tr) => tr.stop());
      if (videoRef.current) videoRef.current.srcObject = null;
      setLiveDetections(null);
    };
  }, [testStreaming, qc, addToast, maybeAutoTriggerPopup]);

  // Also watch remote USB mobile /satellite-cam stream frames while Test page is open!
  useEffect(() => {
    if (!cam?.has_reading || !cam.ts) return;
    const isFire =
      cam.confirmed ||
      cam.prediction === "REAL_FIRE" ||
      cam.prediction === "SUSPECTED_FIRE";
    if (!isFire) return;
    maybeAutoTriggerPopup(cam.confidence ?? 0.6, cam.ts);
  }, [cam?.has_reading, cam?.ts, cam?.confirmed, cam?.prediction, cam?.confidence, maybeAutoTriggerPopup]);

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (uploadedPreviewUrl) URL.revokeObjectURL(uploadedPreviewUrl);
    const localUrl = URL.createObjectURL(f);
    setUploadedPreviewUrl(localUrl);
    try {
      const res = await apiClient.detectFire(f, siteId, "demo-test-upload");
      setLiveDetections({
        boxes: res.boxes ?? [],
        frameWidth: res.frame_width ?? 480,
        frameHeight: res.frame_height ?? 360,
        confirmed: res.confirmed,
      });
      setStreamNote(`Scanned Test Image: ${res.prediction ?? "SCANNED"} • ${(res.confidence * 100).toFixed(1)}%`);
      setFrameTick((t) => t + 1);
      onRefreshAll?.();
      if (
        autoPopupOnFlame &&
        (res.confirmed || res.is_real_fire || res.prediction === "REAL_FIRE" || res.prediction === "SUSPECTED_FIRE")
      ) {
        void runTestSimulation({ confOverride: res.confidence, imageOverride: localUrl });
      }
    } finally {
      e.target.value = "";
    }
  };

  const launchUsbPhoneForTest = async () => {
    setBusyUsb(true);
    try {
      const res = await apiClient.setupUsbCameraBridge(siteId, true);
      onRefreshAll?.();
      addToast({
        title: res.opened_on_phone ? "Mobile Camera Opened for Test" : "USB Tunnel Ready",
        description: res.detail,
        level: "INFO",
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "USB phone launch failed";
      addToast({ title: "USB Phone Error", description: msg, level: "HIGH" });
    } finally {
      setBusyUsb(false);
    }
  };

  const resetTestCamera = async () => {
    setTestStreaming(false);
    setLiveDetections(null);
    setDisplayFrameUrl(null);
    handledCamTsRef.current = null;
    if (uploadedPreviewUrl) {
      URL.revokeObjectURL(uploadedPreviewUrl);
      setUploadedPreviewUrl(null);
    }
    try {
      await apiClient.resetExhibitionCamera(siteId);
      setStreamNote("Test stream reset — ready for next scan");
      onRefreshAll?.();
    } catch {
      // ignore
    }
  };

  const selectedSite = sites.find((s) => s.id === testSiteId);
  const activePreviewUrl = testStreaming ? null : (uploadedPreviewUrl || displayFrameUrl);
  const overlayBoxes = testStreaming ? (liveDetections?.boxes ?? []) : (cam?.boxes ?? liveDetections?.boxes ?? []);
  const overlayW = Math.max(1, testStreaming ? (liveDetections?.frameWidth ?? 480) : (cam?.frame_width ?? 480));
  const overlayH = Math.max(1, testStreaming ? (liveDetections?.frameHeight ?? 360) : (cam?.frame_height ?? 360));
  const hasHotBox = overlayBoxes.some((b) => b.confidence >= 0.35 || cam?.confirmed || liveDetections?.confirmed);

  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left: Prefixed Location, Presets & Environmental Values for Live Demo */}
        <div className="lg:col-span-6 rounded-[4px] border border-fgborder bg-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FlaskConical className="h-4 w-4 text-accent" />
              <h2 className="text-sm font-bold uppercase tracking-wider text-fgtext">
                Live Demo Test Setup (Prefixed Values)
              </h2>
            </div>
            <span className="rounded-[3px] border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold font-mono-num text-emerald-400">
              NO SMS SENT
            </span>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-fgmuted">
              1. Choose Simulated Fire Location (Camera stream stays connected)
            </label>
            <select
              value={testSiteId}
              onChange={(e) => {
                setTestSiteId(e.target.value);
              }}
              className="w-full rounded-[3px] border border-fgborder bg-elevated px-3 py-2 text-xs font-medium text-fgtext"
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} — {s.district} ({s.lat.toFixed(3)}, {s.lon.toFixed(3)} • slope {s.slope_deg}°)
                </option>
              ))}
            </select>
            {selectedSite && (
              <div className="text-[11px] font-mono-num text-fgmuted flex items-center gap-1.5">
                <MapPin className="h-3 w-3 text-accent" />
                {selectedSite.province} • Elev {selectedSite.elevation_m}m • Slope {selectedSite.slope_deg}°
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-fgmuted">2. Prefix Scenario Values</label>
              <label className="inline-flex items-center gap-1.5 text-[11px] font-mono-num text-accent cursor-pointer">
                <input
                  type="checkbox"
                  checked={prefixLockEnabled}
                  onChange={(e) => setPrefixLockEnabled(e.target.checked)}
                />
                <Lock className="h-3 w-3" />
                <span>Use Prefixed Values on Live Stream</span>
              </label>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              {(Object.keys(TEST_PRESETS) as TestPresetKey[]).map((key) => {
                const p = TEST_PRESETS[key];
                const active = preset === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => applyPreset(key)}
                    className={`rounded-[4px] border p-2.5 text-left transition-colors ${
                      active
                        ? "border-accent bg-accent/15 text-fgtext"
                        : "border-fgborder bg-elevated/50 text-fgmuted hover:text-fgtext"
                    }`}
                  >
                    <div className="text-xs font-bold">{p.label}</div>
                    <div className="text-[10px] mt-0.5 opacity-80">{p.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
            <label className="space-y-1">
              <span className="text-[10px] text-fgmuted">Conf %</span>
              <input
                type="number"
                min={0}
                max={100}
                value={cameraConfPct}
                onChange={(e) => setCameraConfPct(Number(e.target.value))}
                className="w-full rounded-[3px] border border-fgborder bg-elevated px-2 py-1.5 font-mono-num text-fgtext"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-fgmuted">Temp (°C)</span>
              <input
                type="number"
                step={0.5}
                min={5}
                max={75}
                value={tempC}
                onChange={(e) => setTempC(Number(e.target.value))}
                className="w-full rounded-[3px] border border-fgborder bg-elevated px-2 py-1.5 font-mono-num text-fgtext"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-fgmuted">Hum (%)</span>
              <input
                type="number"
                min={5}
                max={100}
                value={humidityPct}
                onChange={(e) => setHumidityPct(Number(e.target.value))}
                className="w-full rounded-[3px] border border-fgborder bg-elevated px-2 py-1.5 font-mono-num text-fgtext"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-fgmuted">Wind (m/s)</span>
              <input
                type="number"
                step={0.5}
                min={0}
                max={45}
                value={windMs}
                onChange={(e) => setWindMs(Number(e.target.value))}
                className="w-full rounded-[3px] border border-fgborder bg-elevated px-2 py-1.5 font-mono-num text-fgtext"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] text-fgmuted">Smoke</span>
              <input
                type="number"
                min={0}
                max={1023}
                value={smokeRaw}
                onChange={(e) => setSmokeRaw(Number(e.target.value))}
                className="w-full rounded-[3px] border border-fgborder bg-elevated px-2 py-1.5 font-mono-num text-fgtext"
              />
            </label>
          </div>

          <div className="space-y-2 rounded-[4px] border border-fgborder bg-elevated/40 p-3 text-xs">
            <label className="flex items-center gap-2 cursor-pointer text-fgtext font-medium">
              <input
                type="checkbox"
                checked={autoPopupOnFlame}
                onChange={(e) => setAutoPopupOnFlame(e.target.checked)}
              />
              <span>Auto-popup Brigades &amp; Cost with Sound when Test/Mobile Camera detects fire</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer text-fgmuted text-[11px]">
              <input
                type="checkbox"
                checked={allowSmsOption}
                onChange={(e) => setAllowSmsOption(e.target.checked)}
              />
              <MessageSquare className="h-3.5 w-3.5 text-sky-400" />
              <span>Enable Optional SMS button inside popup (OFF by default — no SMS sent)</span>
            </label>
          </div>

          <button
            type="button"
            disabled={busySim}
            onClick={() => void runTestSimulation()}
            className="w-full inline-flex items-center justify-center gap-2 rounded-[3px] bg-accent px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-white hover:bg-accent-hover disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            {busySim ? "Calculating..." : "Run Test Popup Now (With Prefixed Values)"}
          </button>
        </div>

        {/* Right: Dedicated Live Streaming Window for Test & Mobile Camera Demo */}
        <div className="lg:col-span-6 rounded-[4px] border border-fgborder bg-surface p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Camera className="h-4 w-4 text-accent" />
              <h3 className="text-sm font-bold uppercase tracking-wider text-fgtext">
                Test Live Camera Stream (Mobile / Webcam)
              </h3>
            </div>
            <span
              className={`rounded-[3px] border px-2 py-0.5 text-[10px] font-bold font-mono-num ${
                usbPhone?.connected
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                  : "border-fgborder bg-elevated text-fgmuted"
              }`}
            >
              {usbPhone?.connected ? `USB: ${usbPhone.model}` : "WEBCAM / PHOTO READY"}
            </span>
          </div>

          <div
            style={{ aspectRatio: `${overlayW} / ${overlayH}` }}
            className={`relative w-full max-h-[340px] mx-auto overflow-hidden rounded-[4px] border bg-black ${
              hasHotBox ? "border-red-500 shadow-[0_0_20px_rgba(239,68,68,0.35)]" : "border-fgborder"
            }`}
          >
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`absolute inset-0 h-full w-full object-fill ${testStreaming ? "block" : "hidden"}`}
            />
            {activePreviewUrl && (
              <img
                src={activePreviewUrl}
                alt="Test fire stream frame"
                className="h-full w-full object-fill"
              />
            )}
            {(testStreaming || activePreviewUrl) && overlayBoxes.length > 0 && (
              <svg
                viewBox={`0 0 ${overlayW} ${overlayH}`}
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-0 h-full w-full"
              >
                {overlayBoxes.map((b, i) => {
                  const bw = Math.max(8, b.x2 - b.x1);
                  const bh = Math.max(8, b.y2 - b.y1);
                  const hot = b.confidence >= 0.35 || cam?.confirmed || liveDetections?.confirmed;
                  const stroke = hot ? "#ef4444" : "#f59e0b";
                  return (
                    <g key={`${b.label}-${i}`}>
                      <rect
                        x={b.x1}
                        y={b.y1}
                        width={bw}
                        height={bh}
                        fill={stroke}
                        fillOpacity={0.16}
                        stroke={stroke}
                        strokeWidth={Math.max(2, overlayW * 0.006)}
                      />
                      <rect x={b.x1} y={b.y1 > 22 ? b.y1 - 20 : b.y1 + 4} width={108} height={18} rx={2} fill={stroke} />
                      <text
                        x={b.x1 + 5}
                        y={(b.y1 > 22 ? b.y1 - 20 : b.y1 + 4) + 13}
                        fill="#ffffff"
                        fontSize={11}
                        fontWeight="700"
                        fontFamily="ui-monospace, SFMono-Regular, monospace"
                      >
                        {`${(b.label || "FIRE").toUpperCase()} ${Math.round(b.confidence * 100)}%`}
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}
            {!testStreaming && !activePreviewUrl && (
              <div className="flex h-full min-h-[240px] flex-col items-center justify-center p-5 text-center text-xs text-fgmuted space-y-1.5">
                <Smartphone className="h-7 w-7 mx-auto text-fgmuted/60" />
                <div className="font-semibold text-fgtext">Ready for Live Test Streaming</div>
                <div>
                  Connect your Mobile Camera over USB or start Webcam Stream — any detected flame pops up
                  Brigades &amp; Cost using your prefixed values.
                </div>
              </div>
            )}
          </div>
          <canvas ref={canvasRef} className="hidden" />

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-num text-fgmuted">
            <span className="truncate">
              {testStreaming
                ? streamNote
                : cam?.has_reading
                  ? `Live ${cam.camera_id ?? "cam"}: ${cam.prediction} • ${Math.round((cam.confidence ?? 0) * 100)}%`
                  : streamNote}
            </span>
            <span>{cam?.ts ? new Date(cam.ts).toLocaleTimeString() : ""}</span>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setTestStreaming((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-[3px] px-3 py-2 text-xs font-semibold text-white ${
                testStreaming ? "bg-red-600 hover:bg-red-700" : "bg-emerald-600 hover:bg-emerald-700"
              }`}
            >
              {testStreaming ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {testStreaming ? "Stop Test Stream" : "Start Test Camera Stream"}
            </button>

            <button
              type="button"
              disabled={busyUsb || !usbPhone?.connected}
              onClick={() => void launchUsbPhoneForTest()}
              className="inline-flex items-center gap-1.5 rounded-[3px] border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-400 hover:bg-sky-500/20 disabled:opacity-50"
            >
              <Usb className="h-3.5 w-3.5" />
              {busyUsb ? "Launching..." : "Open Mobile Camera (USB)"}
            </button>

            <input ref={phoneCamInputRef} type="file" accept="image/*" capture="environment" onChange={handleImagePick} className="hidden" />
            <input ref={fileInputRef} type="file" accept="image/*" onChange={handleImagePick} className="hidden" />

            <button
              type="button"
              onClick={() => phoneCamInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-[3px] border border-fgborder bg-elevated px-3 py-2 text-xs font-medium text-fgtext hover:border-accent/50"
            >
              <Camera className="h-3.5 w-3.5" />
              Take Photo
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-[3px] border border-fgborder bg-elevated px-3 py-2 text-xs font-medium text-fgtext hover:border-accent/50"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload Image
            </button>

            <a
              href={`${API_BASE_URL}/satellite-cam?site_id=${encodeURIComponent(siteId)}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-[3px] border border-fgborder bg-elevated px-3 py-2 text-xs font-medium text-fgmuted hover:text-fgtext"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              /satellite-cam
            </a>

            <button
              type="button"
              onClick={() => void resetTestCamera()}
              className="ml-auto inline-flex items-center gap-1.5 rounded-[3px] border border-fgborder bg-elevated px-2.5 py-2 text-xs font-medium text-fgmuted hover:text-red-400"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          </div>
        </div>
      </div>

      <TestImpactModal
        open={popupOpen}
        simResult={simResult}
        imageUrl={popupImageUrl}
        allowSmsOption={allowSmsOption}
        soundTriggerKey={soundTriggerKey}
        onClose={() => setPopupOpen(false)}
      />
    </div>
  );
}
