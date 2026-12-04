import React, { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Camera,
  ExternalLink,
  FlaskConical,
  Play,
  RefreshCw,
  RotateCcw,
  Smartphone,
  Square,
  Upload,
  Usb,
} from "lucide-react";
import { apiClient, API_BASE_URL } from "@/api/client";
import type { DemoTestSimResult, DetectionBox, ExhibitionReadings, Site, UsbPhoneStatus } from "@/api/types";
import { TestImpactModal } from "@/components/demo/TestImpactModal";
import { useAppStore } from "@/store/useAppStore";

interface Props {
  siteId: string;
  sites?: Site[];
  readings?: ExhibitionReadings;
  usbPhone?: UsbPhoneStatus;
  usbError: boolean;
  autoFlowEnabled?: boolean;
  onSelectSite?: (siteId: string) => void;
  onAdvanceToThermometer?: (reason: string) => void;
  onRefreshAll: () => void;
}

export function DemoCameraPage({
  siteId,
  sites = [],
  readings,
  usbPhone,
  usbError,
  autoFlowEnabled = false,
  onSelectSite,
  onAdvanceToThermometer,
  onRefreshAll,
}: Props) {
  const qc = useQueryClient();
  const addToast = useAppStore((s) => s.addToast);
  const [camStreaming, setCamStreaming] = useState(false);
  const [camNote, setCamNote] = useState("Ready — connect phone over USB or start laptop webcam");
  const [frameTick, setFrameTick] = useState(0);
  const [displayFrameUrl, setDisplayFrameUrl] = useState<string | null>(null);
  const [busyBridge, setBusyBridge] = useState(false);
  const [bridgeNote, setBridgeNote] = useState<string | null>(null);
  const [liveDetections, setLiveDetections] = useState<{
    boxes: DetectionBox[];
    frameWidth: number;
    frameHeight: number;
    confirmed: boolean;
  } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const camCaptureRef = useRef<HTMLInputElement | null>(null);
  const siteIdRef = useRef(siteId);
  siteIdRef.current = siteId;
  const addToastRef = useRef(addToast);
  addToastRef.current = addToast;

  useEffect(() => {
    setLiveDetections(null);
    setDisplayFrameUrl(null);
  }, [siteId]);

  useEffect(() => {
    if (!camStreaming) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer: number | null = null;
    let inFlight = false;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCamStreaming(false);
      setCamNote("Live video requires HTTPS or http://localhost. Use 'Take Phone Photo' or USB Phone Camera.");
      addToastRef.current({
        title: "Live webcam blocked on insecure HTTP URL",
        description: "On mobile, use 'Take Phone Photo' or open /satellite-cam via USB localhost:8000 in Chrome.",
        level: "HIGH",
      });
      return;
    }

    const openWebcam = async (): Promise<MediaStream> => {
      const attempts: MediaStreamConstraints[] = [
        { video: { facingMode: { ideal: "environment" }, width: { ideal: 640 }, height: { ideal: 480 } }, audio: false },
        { video: true, audio: false },
      ];
      let lastErr: unknown = null;
      for (const constraints of attempts) {
        try {
          return await navigator.mediaDevices.getUserMedia(constraints);
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr;
    };

    openWebcam()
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
        setCamNote("Streaming frames to YOLOv8 AI every 2s...");

        const sendFrame = () => {
          if (cancelled || inFlight) return;
          const vid = videoRef.current;
          const c = canvasRef.current;
          if (!vid || !c || !vid.videoWidth || !vid.videoHeight) return;
          inFlight = true;
          c.width = 480;
          c.height = Math.max(240, Math.round((480 * vid.videoHeight) / vid.videoWidth));
          c.getContext("2d")?.drawImage(vid, 0, 0, c.width, c.height);
          c.toBlob(
            async (blob) => {
              if (!blob || cancelled) {
                inFlight = false;
                return;
              }
              try {
                const activeSite = siteIdRef.current;
                const res = await apiClient.detectFire(blob, activeSite, "smartphone-satellite");
                if (cancelled) return;
                setLiveDetections({
                  boxes: res.boxes ?? [],
                  frameWidth: res.frame_width ?? c.width,
                  frameHeight: res.frame_height ?? c.height,
                  confirmed: res.confirmed,
                });
                setCamNote(
                  `${res.prediction ?? "SCANNED"} • ${(res.confidence * 100).toFixed(1)}% (${res.provider ?? "ai"})`
                );
                setFrameTick((t) => t + 1);
                qc.invalidateQueries({ queryKey: ["exhibition-readings", activeSite] });
                if (
                  res.confirmed ||
                  res.is_real_fire ||
                  res.prediction === "REAL_FIRE" ||
                  res.prediction === "SUSPECTED_FIRE"
                ) {
                  handleDetectedFireTransition(
                    res.prediction ?? "REAL_FIRE",
                    res.confidence,
                    `det-${res.detection_id}`
                  );
                }
              } catch (err) {
                if (!cancelled) {
                  setCamNote(err instanceof Error ? `Frame error: ${err.message}` : "Transient frame error");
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
          setCamStreaming(false);
          const isDenied =
            err && (err.name === "NotAllowedError" || err.name === "PermissionDeniedError");
          const msg = isDenied
            ? "Browser blocked camera without prompting. Open in Chrome via USB localhost or reset site Camera permission, or tap 'Take Phone Photo'."
            : err?.message || "Camera access denied or unavailable";
          setCamNote(msg);
          addToastRef.current({ title: "Camera access denied or unavailable", description: msg, level: "HIGH" });
        }
      });

    return () => {
      cancelled = true;
      if (timer) window.clearInterval(timer);
      stream?.getTracks().forEach((tr) => tr.stop());
      if (videoRef.current) videoRef.current.srcObject = null;
      setLiveDetections(null);
    };
  }, [camStreaming, qc]);

  const handleUploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await apiClient.detectFire(file, siteId, "smartphone-satellite");
      setLiveDetections({
        boxes: res.boxes ?? [],
        frameWidth: res.frame_width ?? 480,
        frameHeight: res.frame_height ?? 360,
        confirmed: res.confirmed,
      });
      setCamNote(
        `Scanned: ${res.prediction ?? "SCANNED"} • ${(res.confidence * 100).toFixed(1)}% (${res.provider ?? "ai"})`
      );
      setFrameTick((t) => t + 1);
      onRefreshAll();
      addToast({
        title: `Camera AI: ${res.prediction ?? "Detected"}`,
        description: `Confidence ${(res.confidence * 100).toFixed(1)}%`,
        level: res.confirmed ? "EXTREME" : "INFO",
      });
      if (
        res.confirmed ||
        res.is_real_fire ||
        res.prediction === "REAL_FIRE" ||
        res.prediction === "SUSPECTED_FIRE"
      ) {
        handleDetectedFireTransition(
          res.prediction ?? "REAL_FIRE",
          res.confidence,
          `det-${res.detection_id}`
        );
      }
    } finally {
      e.target.value = "";
    }
  };

  const connectUsbBridge = async (openOnPhone: boolean) => {
    setBusyBridge(true);
    setBridgeNote(null);
    try {
      const res = await apiClient.setupUsbCameraBridge(siteId, openOnPhone);
      setBridgeNote(res.detail);
      onRefreshAll();
      addToast({
        title: res.opened_on_phone ? "USB Phone Camera Launched" : "USB Camera Tunnel Active",
        description: res.detail,
        level: "INFO",
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to connect USB camera bridge";
      setBridgeNote(msg);
      addToast({ title: "USB Camera Bridge Error", description: msg, level: "HIGH" });
    } finally {
      setBusyBridge(false);
    }
  };

  const cam = readings?.camera;
  const ai = readings?.system_overview?.ai;
  const aiEnabled = ai?.processing_enabled ?? true;
  const [busyAiToggle, setBusyAiToggle] = useState(false);
  const [busyReset, setBusyReset] = useState(false);
  const handledFireTsRef = useRef<string | null>(readings?.camera?.ts ?? null);
  const lastTriggeredAtRef = useRef<number>(0);
  const pendingAdvanceTimerRef = useRef<number | null>(null);

  // Live Stream Test Mode (shows Brigade + Cost + Sound Popup while streaming, NO SMS)
  const [streamTestSiteId, setStreamTestSiteId] = useState(siteId);
  const [streamTestPopupMode, setStreamTestPopupMode] = useState(false);
  const [streamTestSmsOption, setStreamTestSmsOption] = useState(false);
  const [busyStreamTest, setBusyStreamTest] = useState(false);
  const [streamTestResult, setStreamTestResult] = useState<DemoTestSimResult | null>(null);
  const [streamPopupOpen, setStreamPopupOpen] = useState(false);
  const [streamPopupImg, setStreamPopupImg] = useState<string | null>(null);
  const [streamSoundKey, setStreamSoundKey] = useState(0);

  useEffect(() => {
    setStreamTestSiteId(siteId);
  }, [siteId]);

  const captureCurrentStreamImage = React.useCallback((): string | null => {
    const v = videoRef.current;
    if (camStreaming && v && v.videoWidth > 0) {
      const snap = document.createElement("canvas");
      snap.width = 480;
      snap.height = Math.max(270, Math.round((480 * v.videoHeight) / v.videoWidth));
      snap.getContext("2d")?.drawImage(v, 0, 0, snap.width, snap.height);
      return snap.toDataURL("image/jpeg", 0.85);
    }
    return displayFrameUrl;
  }, [camStreaming, displayFrameUrl]);

  const triggerStreamImpactTest = React.useCallback(
    async (confOverride?: number) => {
      setBusyStreamTest(true);
      try {
        const snapshotImg = captureCurrentStreamImage();
        const conf =
          confOverride ??
          (readings?.camera?.confidence !== null && readings?.camera?.confidence !== undefined
            ? Math.max(0.55, readings.camera.confidence)
            : 0.85);
        const res = await apiClient.runDemoTestSimulation({
          site_id: streamTestSiteId,
          scenario: "active_fire",
          camera_conf: conf,
          temperature_c: readings?.thermometer?.temperature_c ?? 39.0,
          humidity_pct: readings?.thermometer?.humidity_pct ?? 30.0,
          wind_speed_ms: 7.0,
          wind_dir_deg: 225,
          smoke_raw: readings?.smoke_detector?.smoke_raw ?? 480,
        });
        setStreamPopupImg(snapshotImg);
        setStreamTestResult(res);
        setStreamPopupOpen(true);
        setStreamSoundKey((k) => k + 1);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Live stream test failed";
        addToast({ title: "Stream Test Error", description: msg, level: "HIGH" });
      } finally {
        setBusyStreamTest(false);
      }
    },
    [
      captureCurrentStreamImage,
      readings?.camera?.confidence,
      readings?.thermometer?.temperature_c,
      readings?.thermometer?.humidity_pct,
      readings?.smoke_detector?.smoke_raw,
      streamTestSiteId,
      addToast,
    ]
  );

  const triggerStreamTestRef = useRef(triggerStreamImpactTest);
  triggerStreamTestRef.current = triggerStreamImpactTest;
  const advanceToThermRef = useRef(onAdvanceToThermometer);
  advanceToThermRef.current = onAdvanceToThermometer;
  const autoFlowRef = useRef(autoFlowEnabled);
  autoFlowRef.current = autoFlowEnabled;
  const streamTestPopupModeRef = useRef(streamTestPopupMode);
  streamTestPopupModeRef.current = streamTestPopupMode;

  const handleDetectedFireTransition = React.useCallback(
    (prediction: string | undefined, confidence: number, dedupeKey: string) => {
      if (handledFireTsRef.current === dedupeKey) return;
      handledFireTsRef.current = dedupeKey;
      const nowMs = Date.now();
      if (nowMs - lastTriggeredAtRef.current < 4000) return;
      lastTriggeredAtRef.current = nowMs;

      if (streamTestPopupModeRef.current) {
        void triggerStreamTestRef.current(confidence);
        return;
      }

      if (!autoFlowRef.current || !advanceToThermRef.current) return;
      if (pendingAdvanceTimerRef.current !== null) return;

      setCamStreaming(false);
      const label = prediction ?? "FIRE";
      setCamNote(`🔥 ${label} detected — moving to 2. Thermometer check...`);
      pendingAdvanceTimerRef.current = window.setTimeout(() => {
        pendingAdvanceTimerRef.current = null;
        advanceToThermRef.current?.(
          `Camera detected ${label} (${Math.round(confidence * 100)}%) — reading DHT11 Temperature next...`
        );
      }, 1100);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (pendingAdvanceTimerRef.current !== null) {
        window.clearTimeout(pendingAdvanceTimerRef.current);
        pendingAdvanceTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!cam?.has_reading || !cam.ts) return;
    const isFire =
      cam.confirmed ||
      cam.prediction === "REAL_FIRE" ||
      cam.prediction === "SUSPECTED_FIRE";
    if (!isFire) return;
    handleDetectedFireTransition(cam.prediction, cam.confidence ?? 0.6, cam.ts);
  }, [cam?.has_reading, cam?.ts, cam?.confirmed, cam?.prediction, cam?.confidence, handleDetectedFireTransition]);

  const handleResetCamera = async (opts?: { silentToast?: boolean }) => {
    if (pendingAdvanceTimerRef.current !== null) {
      window.clearTimeout(pendingAdvanceTimerRef.current);
      pendingAdvanceTimerRef.current = null;
    }
    setBusyReset(true);
    setCamStreaming(false);
    setLiveDetections(null);
    setDisplayFrameUrl(null);
    handledFireTsRef.current = null;
    try {
      await apiClient.resetExhibitionCamera(siteId);
      setCamNote("Camera reset — ready for next scan");
      setFrameTick((t) => t + 1);
      onRefreshAll();
      if (!opts?.silentToast) {
        addToast({ title: "Camera detection reset", level: "INFO" });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to reset camera state";
      addToast({ title: "Camera Reset Error", description: msg, level: "HIGH" });
    } finally {
      setBusyReset(false);
    }
  };

  const handleToggleWebcam = () => {
    if (camStreaming) {
      setCamStreaming(false);
      if (autoFlowEnabled && onAdvanceToThermometer) {
        onAdvanceToThermometer("Camera streaming closed — verifying DHT11 Temperature next...");
      }
    } else {
      setCamStreaming(true);
    }
  };

  const toggleAi = async () => {
    setBusyAiToggle(true);
    try {
      const res = await apiClient.toggleAiProcessing(!aiEnabled);
      onRefreshAll();
      addToast({
        title: res.processing_enabled ? "AI Image Processing Resumed" : "AI Image Processing Paused",
        level: "INFO",
      });
    } finally {
      setBusyAiToggle(false);
    }
  };

  const confPct = cam?.has_reading && cam.confidence !== null ? Math.round(cam.confidence * 100) : null;
  const frameImgUrl =
    cam?.has_frame && cam.frame_url
      ? `${API_BASE_URL}${cam.frame_url}?t=${frameTick}&ts=${cam.ts ?? ""}`
      : null;

  useEffect(() => {
    if (!frameImgUrl) {
      setDisplayFrameUrl(null);
      return;
    }
    let cancelled = false;
    const loader = new Image();
    loader.onload = () => {
      if (!cancelled) setDisplayFrameUrl(frameImgUrl);
    };
    loader.src = frameImgUrl;
    return () => {
      cancelled = true;
    };
  }, [frameImgUrl]);
  const overlayBoxes = camStreaming
    ? (liveDetections?.boxes ?? [])
    : (cam?.boxes ?? liveDetections?.boxes ?? []);
  const overlayWidth = Math.max(
    1,
    camStreaming
      ? (liveDetections?.frameWidth ?? 480)
      : (cam?.frame_width ?? liveDetections?.frameWidth ?? 480)
  );
  const overlayHeight = Math.max(
    1,
    camStreaming
      ? (liveDetections?.frameHeight ?? 360)
      : (cam?.frame_height ?? liveDetections?.frameHeight ?? 360)
  );
  const warnThreshold = readings?.thresholds?.camera_warn_conf ?? 0.4;
  const hasHotBox = overlayBoxes.some(
    (b) => cam?.confirmed || liveDetections?.confirmed || b.confidence >= warnThreshold
  );

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      {/* Left: Live Camera Feed & YOLOv8 Output */}
      <div className="lg:col-span-7 rounded-[4px] border border-fgborder bg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Camera className="h-4 w-4 text-accent" />
            <h2 className="text-sm font-bold uppercase tracking-wider text-fgtext">
              Camera Sensor (YOLOv8 Fire Vision)
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-[3px] border px-2 py-0.5 text-[10px] font-bold font-mono-num ${
                !aiEnabled
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-400"
                  : ai?.model_status === "YOLOV8_ONLINE"
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                    : "border-amber-500/40 bg-amber-500/10 text-amber-400"
              }`}
            >
              {!aiEnabled ? "AI PAUSED" : ai?.model_status ?? "CHECKING"}
              {ai?.last_inference_ms != null && aiEnabled ? ` • ${ai.last_inference_ms}ms` : ""}
            </span>
            <span
              className={`rounded-[3px] border px-2.5 py-0.5 text-[10px] font-bold font-mono-num ${
                cam?.prediction === "REAL_FIRE"
                  ? "border-red-500/40 bg-red-500/10 text-red-400"
                  : cam?.prediction === "SUSPECTED_FIRE"
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-400"
                    : cam?.has_reading
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                      : "border-fgborder bg-elevated text-fgmuted"
              }`}
            >
              {cam?.prediction ?? "NO_DATA"}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 text-center">
          <div className="rounded-[4px] border border-fgborder bg-elevated/60 p-3">
            <div className="text-[10px] uppercase text-fgmuted">Fire Confidence</div>
            <div className="mt-1 text-2xl font-bold font-mono-num text-fgtext">
              {confPct !== null ? `${confPct}%` : "--"}
            </div>
          </div>
          <div className="rounded-[4px] border border-fgborder bg-elevated/60 p-3">
            <div className="text-[10px] uppercase text-fgmuted">Flame Boxes</div>
            <div className="mt-1 text-2xl font-bold font-mono-num text-fgtext">
              {cam?.has_reading ? cam.boxes_count : "--"}
            </div>
          </div>
          <div className="rounded-[4px] border border-fgborder bg-elevated/60 p-3">
            <div className="text-[10px] uppercase text-fgmuted">Confirmed</div>
            <div className="mt-1 text-2xl font-bold font-mono-num text-fgtext">
              {cam?.has_reading ? (cam.confirmed ? "YES" : "NO") : "--"}
            </div>
          </div>
        </div>

        <div
          style={{ aspectRatio: `${overlayWidth} / ${overlayHeight}` }}
          className={`relative min-h-[260px] max-h-[420px] w-full mx-auto overflow-hidden rounded-[4px] border bg-black flex items-center justify-center transition-all ${
            hasHotBox
              ? "border-red-500 shadow-[0_0_24px_rgba(239,68,68,0.35)]"
              : "border-fgborder"
          }`}
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className={`h-full w-full object-cover ${camStreaming ? "block" : "hidden"}`}
          />
          {!camStreaming && displayFrameUrl ? (
            <img src={displayFrameUrl} alt="Latest YOLOv8 camera detection" className="h-full w-full object-contain" />
          ) : null}
          {(camStreaming || displayFrameUrl) && overlayBoxes.length > 0 ? (
            <svg
              viewBox={`0 0 ${overlayWidth} ${overlayHeight}`}
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-0 h-full w-full"
            >
              {overlayBoxes.map((b, idx) => {
                const bw = Math.max(8, b.x2 - b.x1);
                const bh = Math.max(8, b.y2 - b.y1);
                const hot = cam?.confirmed || liveDetections?.confirmed || b.confidence >= warnThreshold;
                const stroke = hot ? "#ef4444" : "#f59e0b";
                const corner = Math.max(8, Math.min(22, Math.min(bw, bh) * 0.25));
                const badgeW = Math.max(78, Math.min(overlayWidth - b.x1, 130));
                const badgeY = b.y1 > 22 ? b.y1 - 20 : b.y1 + 4;
                return (
                  <g key={`${b.label}-${idx}`}>
                    <rect
                      x={b.x1}
                      y={b.y1}
                      width={bw}
                      height={bh}
                      fill={stroke}
                      fillOpacity={hot ? 0.16 : 0.1}
                      stroke={stroke}
                      strokeWidth={Math.max(2, overlayWidth * 0.006)}
                    />
                    <path
                      d={[
                        `M ${b.x1} ${b.y1 + corner} L ${b.x1} ${b.y1} L ${b.x1 + corner} ${b.y1}`,
                        `M ${b.x1 + bw - corner} ${b.y1} L ${b.x1 + bw} ${b.y1} L ${b.x1 + bw} ${b.y1 + corner}`,
                        `M ${b.x1} ${b.y1 + bh - corner} L ${b.x1} ${b.y1 + bh} L ${b.x1 + corner} ${b.y1 + bh}`,
                        `M ${b.x1 + bw - corner} ${b.y1 + bh} L ${b.x1 + bw} ${b.y1 + bh} L ${b.x1 + bw} ${b.y1 + bh - corner}`,
                      ].join(" ")}
                      fill="none"
                      stroke="#ffffff"
                      strokeWidth={Math.max(2, overlayWidth * 0.006)}
                      className={hot ? "animate-pulse" : undefined}
                    />
                    <rect
                      x={b.x1}
                      y={badgeY}
                      width={badgeW}
                      height={18}
                      rx={2}
                      fill={stroke}
                    />
                    <text
                      x={b.x1 + 5}
                      y={badgeY + 13}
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
          ) : null}
          {!camStreaming && !displayFrameUrl ? (
            <div className="p-6 text-center text-xs text-fgmuted space-y-1.5">
              <Smartphone className="h-7 w-7 mx-auto text-fgmuted/60" />
              <div className="font-semibold text-fgtext">No real camera frame captured yet</div>
              <div>Connect your USB phone camera, start laptop webcam, or upload a test frame.</div>
            </div>
          ) : null}
        </div>
        <canvas ref={canvasRef} className="hidden" />

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-num text-fgmuted">
          <span className="truncate">{camNote}</span>
          <span>{cam?.ts ? `Last frame: ${new Date(cam.ts).toLocaleTimeString()}` : "Awaiting frame"}</span>
        </div>

        <div className="flex flex-wrap gap-2 pt-2 border-t border-fgborder">
          <button
            type="button"
            onClick={handleToggleWebcam}
            className={`inline-flex items-center gap-1.5 rounded-[3px] px-3 py-2 text-xs font-semibold text-white ${
              camStreaming ? "bg-red-600 hover:bg-red-700" : "bg-accent hover:bg-accent-hover"
            }`}
          >
            {camStreaming ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {camStreaming ? "Stop Webcam" : "Start Webcam Feed"}
          </button>

          <input ref={fileInputRef} type="file" accept="image/*" onChange={handleUploadImage} className="hidden" />
          <input
            ref={camCaptureRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleUploadImage}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => camCaptureRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-[3px] border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-400 hover:bg-sky-500/20"
          >
            <Camera className="h-3.5 w-3.5" />
            Take Phone Photo
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-[3px] border border-fgborder bg-elevated px-3 py-2 text-xs font-medium text-fgtext hover:border-accent/50"
          >
            <Upload className="h-3.5 w-3.5" />
            Upload Frame
          </button>

          <a
            href={`${API_BASE_URL}/satellite-cam?site_id=${encodeURIComponent(siteId)}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-[3px] border border-fgborder bg-elevated px-3 py-2 text-xs font-medium text-fgmuted hover:text-fgtext"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Open /satellite-cam
          </a>

          <button
            type="button"
            disabled={busyReset}
            onClick={() => void handleResetCamera()}
            title="Clear last detection, bounding boxes, and camera frame"
            className="inline-flex items-center gap-1.5 rounded-[3px] border border-fgborder bg-elevated px-3 py-2 text-xs font-medium text-fgtext hover:border-red-500/50 hover:text-red-400 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {busyReset ? "Resetting..." : "Reset Camera"}
          </button>

          {onAdvanceToThermometer && (
            <button
              type="button"
              onClick={() => onAdvanceToThermometer("Proceeding to Thermometer verification...")}
              className="inline-flex items-center gap-1.5 rounded-[3px] border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-400 hover:bg-emerald-500/20"
            >
              Next: Thermometer
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            disabled={busyAiToggle}
            onClick={toggleAi}
            className={`ml-auto inline-flex items-center gap-1.5 rounded-[3px] border px-3 py-2 text-xs font-semibold ${
              aiEnabled
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20"
                : "border-amber-500/40 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20"
            }`}
          >
            {aiEnabled ? "Pause AI Processing" : "Resume AI Processing"}
          </button>
        </div>
      </div>

      {/* Right: USB Android Phone Camera Bridge */}
      <div className="lg:col-span-5 rounded-[4px] border border-fgborder bg-surface p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Usb className="h-4 w-4 text-sky-600" />
            <h3 className="text-sm font-bold uppercase tracking-wider text-fgtext">
              USB Mobile Camera Link
            </h3>
          </div>
          <button
            type="button"
            onClick={onRefreshAll}
            title="Refresh USB connection"
            className="rounded-[3px] border border-fgborder bg-elevated p-1.5 text-fgmuted hover:text-fgtext"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="rounded-[4px] border border-fgborder bg-elevated/50 p-3.5 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-fgmuted">USB Status</span>
            {usbPhone?.connected ? (
              <span className="font-mono-num font-bold text-emerald-600">
                CONNECTED ({usbPhone.model ?? "Android"})
              </span>
            ) : (
              <span className="font-mono-num font-bold text-amber-600">
                {usbError ? "ERROR" : (usbPhone?.state ?? "CHECKING").toUpperCase()}
              </span>
            )}
          </div>
          <div className="flex items-center justify-between">
            <span className="text-fgmuted">Battery / SIM</span>
            <span className="font-mono-num text-fgtext">
              {usbPhone?.battery_level !== null && usbPhone?.battery_level !== undefined
                ? `${usbPhone.battery_level}%`
                : "--"}{" "}
              / {usbPhone?.carrier ?? "--"}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-fgmuted">USB Tunnel (tcp:8000)</span>
            <span
              className={`font-mono-num font-bold ${
                usbPhone?.camera_bridge_ready ? "text-emerald-600" : "text-fgmuted"
              }`}
            >
              {usbPhone?.camera_bridge_ready ? "ACTIVE" : "STANDBY"}
            </span>
          </div>
        </div>

        <div className="rounded-[3px] border border-fgborder bg-elevated/40 p-3 text-[11px] font-mono-num text-fgmuted">
          {usbPhone?.hint ?? "Checking ADB USB connection..."}
        </div>

        <div className="space-y-2">
          <button
            type="button"
            disabled={busyBridge || !usbPhone?.connected}
            onClick={() => connectUsbBridge(true)}
            className="w-full inline-flex items-center justify-center gap-2 rounded-[3px] bg-accent px-4 py-2.5 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
          >
            <Smartphone className="h-4 w-4" />
            {busyBridge ? "Connecting USB Tunnel..." : "Connect USB Camera & Open on Phone"}
          </button>
          <button
            type="button"
            disabled={busyBridge || !usbPhone?.connected}
            onClick={() => connectUsbBridge(false)}
            className="w-full rounded-[3px] border border-fgborder bg-elevated px-3 py-2 text-xs font-medium text-fgtext hover:border-accent/50 disabled:opacity-50"
          >
            Bind USB Port Only (adb reverse tcp:8000)
          </button>
        </div>

        {bridgeNote && (
          <div className="rounded-[3px] border border-accent/30 bg-accent/5 px-3 py-2 text-[11px] font-mono-num text-accent">
            {bridgeNote}
          </div>
        )}

        {/* Live Stream Test Section (No SMS) */}
        <div className="pt-3 border-t border-fgborder space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <FlaskConical className="h-3.5 w-3.5 text-amber-400" />
              <span className="text-xs font-bold uppercase tracking-wider text-fgtext">
                Test While Streaming (No SMS)
              </span>
            </div>
            <span className="rounded-[2px] border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-bold font-mono-num text-emerald-400">
              SMS OFF
            </span>
          </div>

          {sites.length > 0 && (
            <select
              value={streamTestSiteId}
              onChange={(e) => {
                setStreamTestSiteId(e.target.value);
                onSelectSite?.(e.target.value);
              }}
              className="w-full rounded-[3px] border border-fgborder bg-elevated px-2.5 py-1.5 text-xs text-fgtext"
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  Test Location: {s.name} ({s.district})
                </option>
              ))}
            </select>
          )}

          <label className="flex items-center gap-2 text-[11px] text-fgmuted cursor-pointer">
            <input
              type="checkbox"
              checked={streamTestPopupMode}
              onChange={(e) => setStreamTestPopupMode(e.target.checked)}
            />
            <span>Auto-popup Brigades &amp; Cost with Sound when live stream detects flame</span>
          </label>

          <label className="flex items-center gap-2 text-[11px] text-fgmuted cursor-pointer">
            <input
              type="checkbox"
              checked={streamTestSmsOption}
              onChange={(e) => setStreamTestSmsOption(e.target.checked)}
            />
            <span>Show optional SMS button inside popup (OFF by default)</span>
          </label>

          <button
            type="button"
            disabled={busyStreamTest}
            onClick={() => void triggerStreamImpactTest()}
            className="w-full inline-flex items-center justify-center gap-2 rounded-[3px] border border-amber-500/50 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/25 disabled:opacity-50"
          >
            <FlaskConical className="h-3.5 w-3.5" />
            {busyStreamTest ? "Calculating..." : "Test Current Stream Frame (Popup + Sound)"}
          </button>
        </div>
      </div>

      <TestImpactModal
        open={streamPopupOpen}
        simResult={streamTestResult}
        imageUrl={streamPopupImg}
        allowSmsOption={streamTestSmsOption}
        soundTriggerKey={streamSoundKey}
        onClose={() => setStreamPopupOpen(false)}
      />
    </div>
  );
}
