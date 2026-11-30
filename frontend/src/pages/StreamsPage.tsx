import React, { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Film,
  Play,
  Radio,
  Square,
  Upload,
  Video,
  Youtube,
} from "lucide-react";
import { apiClient } from "@/api/client";
import type { DetectResult, Site } from "@/api/types";
import { EmptyState, RiskBadge, SimulatedBadge } from "@/components/ui/Primitives";
import { useAppStore } from "@/store/useAppStore";

function extractYoutubeId(url: string): string | null {
  const m = url.match(/(?:youtube\.com\/(?:watch\?v=|live\/|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/);
  return m ? m[1] : null;
}

export function StreamsPage({ sites }: { sites: Site[] }) {
  const qc = useQueryClient();
  const addToast = useAppStore((s) => s.addToast);
  const triggerExtremePulse = useAppStore((s) => s.triggerExtremePulse);

  const [siteId, setSiteId] = useState(sites[0]?.id ?? "site-chitwan-kasara");
  const [streamName, setStreamName] = useState("Live Forest Watchtower / YouTube");
  const [sourceUrl, setSourceUrl] = useState("");
  const [intervalSec, setIntervalSec] = useState(2.5);
  const [starting, setStarting] = useState(false);
  const [tick, setTick] = useState(0);

  // Local MP4/WebM Video File player & frame analyzer
  const [videoSrc, setVideoSrc] = useState<string | null>(null);
  const [browserDetecting, setBrowserDetecting] = useState(false);
  const [browserResult, setBrowserResult] = useState<DetectResult | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const { data: streams = [] } = useQuery({
    queryKey: ["streams"],
    queryFn: () => apiClient.listStreams(),
    refetchInterval: 2000,
  });

  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 2000);
    return () => window.clearInterval(id);
  }, []);

  // Extract frames from uploaded browser <video> and send to real YOLOv8 /api/v1/detect
  useEffect(() => {
    if (!browserDetecting || !videoSrc) return;
    const timer = window.setInterval(() => {
      const v = videoRef.current;
      const outCanvas = overlayCanvasRef.current;
      if (!v || !outCanvas || !v.videoWidth || !v.videoHeight) return;

      outCanvas.width = 640;
      outCanvas.height = Math.round((640 * v.videoHeight) / v.videoWidth);
      const ctx = outCanvas.getContext("2d")!;
      ctx.drawImage(v, 0, 0, outCanvas.width, outCanvas.height);

      outCanvas.toBlob(
        async (blob) => {
          if (!blob) return;
          const res = await apiClient.detectFire(blob, siteId, "cctv-video-player");
          setBrowserResult(res);
          if (res.confirmed) {
            triggerExtremePulse();
            qc.invalidateQueries({ queryKey: ["sites"] });
            qc.invalidateQueries({ queryKey: ["alerts"] });
            qc.invalidateQueries({ queryKey: ["stats"] });
          }
        },
        "image/jpeg",
        0.85
      );
    }, 2000);
    return () => window.clearInterval(timer);
  }, [browserDetecting, videoSrc, siteId, qc, triggerExtremePulse]);

  const handleStartRemoteStream = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceUrl.trim()) return;
    setStarting(true);
    try {
      const res = await apiClient.startStream({
        site_id: siteId,
        name: streamName.trim() || "Live Stream",
        source_url: sourceUrl.trim(),
        interval_sec: intervalSec,
      });
      await qc.invalidateQueries({ queryKey: ["streams"] });
      addToast({
        title: `Monitoring started: ${res.name}`,
        description: `Source: ${res.source_type} -> ${siteId}`,
        level: "INFO",
      });
    } finally {
      setStarting(false);
    }
  };

  const handleUploadVideoToBackend = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setVideoSrc(URL.createObjectURL(file));
    if (apiClient.isMockMode()) {
      setBrowserDetecting(true);
      return;
    }
    setBrowserDetecting(false);
    try {
      await apiClient.uploadVideoStream(file, siteId, file.name);
      await qc.invalidateQueries({ queryKey: ["streams"] });
      addToast({ title: `Uploaded & monitoring CCTV clip: ${file.name}`, level: "INFO" });
    } catch (err) {
      setBrowserDetecting(true);
      addToast({
        title: "Fallback to browser frame analyzer",
        description: err instanceof Error ? err.message : "Analyzing frames in browser",
        level: "INFO",
      });
    }
  };

  const activeYoutubeStream = streams.find((s) => s.status === "running" && s.source_type === "youtube");
  const ytId = activeYoutubeStream ? extractYoutubeId(activeYoutubeStream.source_url) : extractYoutubeId(sourceUrl);

  return (
    <div className="mx-auto max-w-7xl p-6 sm:p-8 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-fgtext">
            Live CCTV, YouTube & Video Stream Monitor
          </h1>
          <p className="mt-1 text-sm text-fgmuted">
            Real-time YOLOv8 frame extraction & fire detection on YouTube streams, RTSP CCTV cameras, IP Webcams, or MP4 footage.
          </p>
        </div>
        <select
          value={siteId}
          onChange={(e) => setSiteId(e.target.value)}
          className="w-full sm:w-80 rounded-[3px] border border-fgborder bg-surface px-3.5 py-2.5 text-xs font-medium text-fgtext"
        >
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.district})
            </option>
          ))}
        </select>
      </div>

      {/* Section 1: Real YouTube / RTSP / IP Webcam Backend Worker */}
      <div className="apple-card p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Youtube className="h-5 w-5 text-red-600" />
            <h2 className="text-base font-semibold text-fgtext">
              Start Real Stream Monitor (YouTube / RTSP / IP Camera)
            </h2>
          </div>
          <span className="rounded-[3px] border border-fgborder bg-elevated px-2.5 py-1 text-[11px] font-mono-num text-fgmuted">
            Backend: {apiClient.isMockMode() ? "MOCK MODE (Switch in Settings)" : "LIVE YOLOv8 + yt-dlp + ffmpeg"}
          </span>
        </div>

        <form onSubmit={handleStartRemoteStream} className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <input
            value={streamName}
            onChange={(e) => setStreamName(e.target.value)}
            placeholder="Camera / Stream Name"
            className="md:col-span-3 rounded-[3px] border border-fgborder bg-elevated px-3 py-2 text-xs text-fgtext"
          />
          <input
            required
            value={sourceUrl}
            onChange={(e) => setSourceUrl(e.target.value)}
            placeholder="Paste real YouTube URL (https://youtube.com/watch?v=...), rtsp://..., or http://.../shot.jpg"
            className="md:col-span-6 rounded-[3px] border border-fgborder bg-elevated px-3 py-2 text-xs font-mono-num text-fgtext"
          />
          <input
            type="number"
            min={1}
            max={30}
            step={0.5}
            value={intervalSec}
            onChange={(e) => setIntervalSec(Number(e.target.value))}
            title="Frame interval (seconds)"
            className="md:col-span-1 rounded-[3px] border border-fgborder bg-elevated px-3 py-2 text-xs font-mono-num text-fgtext"
          />
          <button
            type="submit"
            disabled={starting}
            className="md:col-span-2 inline-flex items-center justify-center gap-2 rounded-[3px] bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover shadow-accentGlow"
          >
            <Play className="h-3.5 w-3.5" />
            {starting ? "Starting..." : "Start Monitor"}
          </button>
        </form>

        {/* Active Streams with Actual Annotated Frames */}
        {streams.length === 0 ? (
          <EmptyState
            icon={Video}
            title="No active CCTV or YouTube streams"
            description="Paste any real YouTube forest/wildfire video URL, RTSP camera URL, or upload an MP4 CCTV file below to view real YOLOv8 detections."
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {streams.map((s) => (
              <div key={s.stream_id} className="rounded-[4px] border border-fgborder bg-elevated/50 p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-fgtext">{s.name}</span>
                      <span className="rounded-[3px] border border-fgborder bg-surface px-1.5 py-0.5 text-[10px] font-mono-num uppercase text-fgmuted">
                        {s.source_type}
                      </span>
                      {s.last_detection && (
                        <span className="rounded-[3px] border border-fgborder bg-surface px-1.5 py-0.5 text-[10px] font-mono-num uppercase text-fgtext">
                          {s.last_detection.provider}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono-num text-fgmuted mt-0.5">
                      {s.site_id} • Frames Analyzed: <b>{s.frames_analyzed}</b> • Status: <b>{s.status}</b>
                    </div>
                  </div>

                  {s.status === "running" && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiClient.stopStream(s.stream_id);
                        qc.invalidateQueries({ queryKey: ["streams"] });
                      }}
                      className="inline-flex items-center gap-1 rounded-[3px] border border-red-500/40 bg-red-500/12 px-2.5 py-1 text-[11px] font-semibold text-red-700 dark:text-red-300"
                    >
                      <Square className="h-3 w-3" /> Stop
                    </button>
                  )}
                </div>

                {s.has_frame ? (
                  <img
                    src={apiClient.getStreamFrameUrl(s.stream_id, tick)}
                    alt={s.name}
                    className="h-56 w-full rounded-[3px] object-cover border border-fgborder bg-black"
                  />
                ) : (
                  <div className="flex h-40 items-center justify-center rounded-[3px] border border-dashed border-fgborder bg-surface text-xs text-fgmuted">
                    Extracting live video frame via yt-dlp / ffmpeg...
                  </div>
                )}

                {s.last_detection && (
                  <div className="rounded-[3px] border border-fgborder bg-surface p-3 space-y-1.5 text-xs font-mono-num">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Prediction: <b>{s.last_detection.prediction}</b>
                      </span>
                      <RiskBadge
                        level={
                          s.last_detection.confirmed
                            ? "EXTREME"
                            : s.last_detection.is_real_fire
                            ? "HIGH"
                            : "LOW"
                        }
                      />
                    </div>
                    <div className="flex flex-wrap gap-3 text-[11px] text-fgmuted">
                      <span>is_real_fire: <b className="text-fgtext">{String(s.last_detection.is_real_fire)}</b></span>
                      <span>is_real_model: <b className="text-fgtext">{String(s.last_detection.is_real_model)}</b></span>
                      <span>conf: <b className="text-fgtext">{(s.last_detection.confidence * 100).toFixed(1)}%</b></span>
                      <span>hits: <b className="text-fgtext">{s.last_detection.consecutive_hits}/2</b></span>
                    </div>
                  </div>
                )}

                {s.error && (
                  <div className="rounded-[3px] border border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] text-red-700 dark:text-red-300 font-mono-num">
                    Stream Error: {s.error}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* YouTube Live Visual Embed */}
        {ytId && (
          <div className="rounded-[4px] border border-fgborder bg-elevated/40 p-4 space-y-2">
            <div className="text-xs font-semibold text-fgtext">YouTube Video Player ({ytId})</div>
            <div className="aspect-video max-h-80 w-full overflow-hidden rounded-[3px] border border-fgborder bg-black">
              <iframe
                title="YouTube Stream"
                src={`https://www.youtube.com/embed/${ytId}?mute=1`}
                className="h-full w-full"
                allow="autoplay; encrypted-media"
                allowFullScreen
              />
            </div>
          </div>
        )}
      </div>

      {/* Section 2: Upload Local CCTV Video File (.mp4 / .webm) */}
      <div className="apple-card p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Film className="h-5 w-5 text-accent" />
            <h2 className="text-base font-semibold text-fgtext">Upload Local CCTV Footage (.mp4 / .webm)</h2>
          </div>

          <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-[3px] bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover shadow-accentGlow">
            <Upload className="h-3.5 w-3.5" />
            Select & Monitor CCTV Video File
            <input type="file" accept="video/*" onChange={handleUploadVideoToBackend} className="hidden" />
          </label>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <div className="space-y-3">
            {videoSrc ? (
              <>
                <video
                  ref={videoRef}
                  src={videoSrc}
                  controls
                  autoPlay
                  loop
                  muted
                  className="w-full rounded-[4px] border border-fgborder bg-black max-h-72"
                />
                <button
                  type="button"
                  onClick={() => setBrowserDetecting(!browserDetecting)}
                  className={`w-full inline-flex items-center justify-center gap-2 rounded-[3px] py-2.5 text-xs font-semibold text-white ${
                    browserDetecting ? "bg-red-600" : "bg-accent"
                  }`}
                >
                  <Radio className="h-4 w-4" />
                  {browserDetecting ? "Analyzing Real Frames Every 2s (Pause)" : "Resume 2s Frame Analysis"}
                </button>
              </>
            ) : (
              <div className="flex h-48 items-center justify-center rounded-[4px] border border-dashed border-fgborder bg-elevated/50 text-xs text-fgmuted">
                Upload an `.mp4` or `.webm` CCTV recording to run real-time YOLOv8 frame detection.
              </div>
            )}
          </div>

          <div className="rounded-[4px] border border-fgborder bg-elevated/50 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-fgtext">Actual Detection Output</span>
              {browserResult && (
                <SimulatedBadge
                  label={browserResult.is_real_model ? `REAL ${browserResult.provider?.toUpperCase()}` : "MOCK CV"}
                />
              )}
            </div>

            {browserResult?.mock && (
              <div className="flex items-center gap-2 rounded-[3px] border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] font-medium text-amber-800 dark:text-amber-200">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>Fallback mode active — ensure YOLOv8 weights are loaded on backend.</span>
              </div>
            )}

            {browserResult ? (
              <div className="space-y-2 text-xs font-mono-num">
                <div className="flex items-center justify-between">
                  <span>
                    Prediction: <b>{browserResult.prediction ?? "NO_FIRE"}</b>
                  </span>
                  <RiskBadge
                    level={browserResult.confirmed ? "EXTREME" : browserResult.is_real_fire ? "HIGH" : "LOW"}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px] text-fgmuted pt-1">
                  <div>is_real_fire: <b className="text-fgtext">{String(browserResult.is_real_fire)}</b></div>
                  <div>is_real_model: <b className="text-fgtext">{String(browserResult.is_real_model)}</b></div>
                  <div>provider: <b className="text-fgtext">{browserResult.provider ?? "local"}</b></div>
                  <div>confidence: <b className="text-fgtext">{(browserResult.confidence * 100).toFixed(1)}%</b></div>
                  <div>hits: <b className="text-fgtext">{browserResult.consecutive_hits}/2</b></div>
                  <div>boxes: <b className="text-fgtext">{browserResult.boxes.length}</b></div>
                </div>
              </div>
            ) : (
              <div className="text-xs text-fgmuted">Waiting for uploaded video frames...</div>
            )}
            <canvas ref={overlayCanvasRef} className="hidden" />
          </div>
        </div>
      </div>
    </div>
  );
}
