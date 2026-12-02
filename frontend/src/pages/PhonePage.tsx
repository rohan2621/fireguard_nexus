import React, { useEffect, useRef, useState } from "react";
import { Camera, MapPin, Radio, Smartphone } from "lucide-react";
import { apiClient } from "@/api/client";
import { SimulatedBadge } from "@/components/ui/Primitives";
import { useAppStore } from "@/store/useAppStore";

export function PhonePage() {
  const addToast = useAppStore((s) => s.addToast);
  const [coords, setCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [temp, setTemp] = useState(29.0);
  const [humidity, setHumidity] = useState(44);
  const [wind, setWind] = useState(4.5);
  const [telemetryActive, setTelemetryActive] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [camStatus, setCamStatus] = useState("Camera idle");
  const [telCount, setTelCount] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const grabGps = () => {
    if (!navigator.geolocation) {
      addToast({ title: "Geolocation unsupported in this browser", level: "INFO" });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({
          lat: Number(pos.coords.latitude.toFixed(5)),
          lon: Number(pos.coords.longitude.toFixed(5)),
        });
        addToast({ title: "GPS locked", level: "INFO" });
      },
      () => {
        setCoords({ lat: 27.5535, lon: 84.3364 });
        addToast({ title: "Using Chitwan fallback GPS", level: "INFO" });
      }
    );
  };

  // Post telemetry every 3 seconds when active
  useEffect(() => {
    if (!telemetryActive) return;
    const send = async () => {
      await apiClient.postTelemetry({
        device_id: "sim-dev-01",
        temperature_c: temp,
        humidity_pct: humidity,
        wind_speed_ms: wind,
        lat: coords?.lat,
        lon: coords?.lon,
      });
      setTelCount((c) => c + 1);
    };
    send();
    const id = window.setInterval(send, 3000);
    return () => window.clearInterval(id);
  }, [telemetryActive, temp, humidity, wind, coords]);

  // Capture camera frame to /detect every 2 seconds
  useEffect(() => {
    if (!cameraActive) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer: number | null = null;
    let inFlight = false;

    const openCamera = async (): Promise<MediaStream> => {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Camera API requires localhost or HTTPS");
      }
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

    openCamera()
      .then(async (s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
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
                const res = await apiClient.detectFire(blob, "site-chitwan-kasara", "phone-pwa");
                if (!cancelled) {
                  setCamStatus(
                    `Conf ${(res.confidence * 100).toFixed(0)}% • Confirmed: ${res.confirmed} ${
                      res.mock ? "[MOCK]" : ""
                    }`
                  );
                }
              } catch (err) {
                if (!cancelled) {
                  setCamStatus(err instanceof Error ? `Error: ${err.message}` : "Frame upload error");
                }
              } finally {
                inFlight = false;
              }
            },
            "image/jpeg",
            0.75
          );
        };
        timer = window.setInterval(sendFrame, 2000);
        window.setTimeout(sendFrame, 350);
      })
      .catch(() => {
        if (!cancelled) {
          setCamStatus("Camera permission denied or unavailable");
          setCameraActive(false);
        }
      });

    return () => {
      cancelled = true;
      if (timer !== null) window.clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
      if (videoRef.current) videoRef.current.srcObject = null;
    };
  }, [cameraActive]);

  return (
    <div className="mx-auto max-w-md p-4 space-y-4">
      <div className="rounded-card border border-fgborder bg-surface p-4 space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Smartphone className="h-5 w-5 text-accent" />
            <h1 className="text-base font-bold text-fgtext">Phone Demo Sensor Node</h1>
          </div>
          <SimulatedBadge label="DEMO NODE" />
        </div>
        <p className="text-xs text-fgmuted">
          Turns any smartphone into an overhead satellite camera + telemetry transmitter posting through
          /api/v1/detect and /api/v1/telemetry.
        </p>
      </div>

      {/* GPS */}
      <div className="rounded-card border border-fgborder bg-surface p-4 flex items-center justify-between">
        <div className="text-xs">
          <div className="font-semibold text-fgtext">Coordinates</div>
          <div className="font-mono-num text-fgmuted">
            {coords ? `${coords.lat}, ${coords.lon}` : "Not locked yet"}
          </div>
        </div>
        <button
          type="button"
          onClick={grabGps}
          className="inline-flex items-center gap-1.5 rounded-ctrl border border-fgborder bg-elevated px-3 py-2 text-xs font-semibold text-fgtext"
        >
          <MapPin className="h-3.5 w-3.5 text-accent" />
          Use my GPS
        </button>
      </div>

      {/* Camera */}
      <div className="rounded-card border border-fgborder bg-surface p-4 space-y-3">
        <button
          type="button"
          onClick={() => setCameraActive(!cameraActive)}
          className={`w-full inline-flex items-center justify-center gap-2 rounded-ctrl py-2.5 text-xs font-bold text-white ${
            cameraActive ? "bg-red-600" : "bg-accent"
          }`}
        >
          <Camera className="h-4 w-4" />
          {cameraActive ? "Stop Fire Camera Stream" : "Open Camera & Detect Fire (2s)"}
        </button>
        <video ref={videoRef} autoPlay playsInline muted className="w-full rounded-ctrl bg-black max-h-52 object-cover" />
        <canvas ref={canvasRef} className="hidden" />
        <div className="text-center font-mono-num text-xs text-fgmuted">{camStatus}</div>
      </div>

      {/* Telemetry Sliders */}
      <div className="rounded-card border border-fgborder bg-surface p-4 space-y-3 text-xs">
        <div className="flex items-center justify-between">
          <span className="font-bold text-fgtext">Sensor Sliders (POST every 3s)</span>
          <span className="font-mono-num text-emerald-400">Sent: {telCount}</span>
        </div>

        <div>
          <label className="text-fgmuted">Temperature: {temp}°C</label>
          <input type="range" min={10} max={50} step={0.5} value={temp} onChange={(e) => setTemp(Number(e.target.value))} className="w-full accent-[#FF5A1F]" />
        </div>
        <div>
          <label className="text-fgmuted">Humidity: {humidity}%</label>
          <input type="range" min={10} max={95} value={humidity} onChange={(e) => setHumidity(Number(e.target.value))} className="w-full accent-[#FF5A1F]" />
        </div>
        <div>
          <label className="text-fgmuted">Wind Speed: {wind} m/s</label>
          <input type="range" min={0} max={25} step={0.5} value={wind} onChange={(e) => setWind(Number(e.target.value))} className="w-full accent-[#FF5A1F]" />
        </div>

        <button
          type="button"
          onClick={() => setTelemetryActive(!telemetryActive)}
          className={`w-full inline-flex items-center justify-center gap-2 rounded-ctrl py-2.5 text-xs font-bold text-white ${
            telemetryActive ? "bg-emerald-600" : "bg-elevated border border-fgborder text-fgtext"
          }`}
        >
          <Radio className="h-4 w-4" />
          {telemetryActive ? "Streaming Telemetry (Tap to Stop)" : "Start 3s Telemetry Stream"}
        </button>
      </div>
    </div>
  );
}
