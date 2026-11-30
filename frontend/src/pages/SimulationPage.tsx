import React, { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle,
  Flame,
  RotateCcw,
  Upload,
  Wind,
} from "lucide-react";
import { apiClient } from "@/api/client";
import type {
  DetectResult,
  ScenarioType,
  Site,
  SpreadSimulationResult,
} from "@/api/types";
import { NepalFireMap } from "@/components/map/NepalFireMap";
import { RiskBadge } from "@/components/ui/Primitives";
import { useAppStore } from "@/store/useAppStore";

export function SimulationPage({ sites }: { sites: Site[] }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const addToast = useAppStore((s) => s.addToast);
  const triggerExtremePulse = useAppStore((s) => s.triggerExtremePulse);
  const setSelectedSiteId = useAppStore((s) => s.setSelectedSiteId);
  const setActiveSpread = useAppStore((s) => s.setActiveSpread);

  const [siteId, setSiteId] = useState(sites[1]?.id ?? sites[0]?.id ?? "site-chitwan-sauraha");
  const [busyScenario, setBusyScenario] = useState<ScenarioType | null>(null);

  // Vision Upload state
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [detectRes, setDetectRes] = useState<DetectResult | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Spread Simulator state
  const [origin, setOrigin] = useState({ lat: 27.5811, lon: 84.4956 });
  const [windSpeed, setWindSpeed] = useState(9.0);
  const [windDir, setWindDir] = useState(235);
  const [humidity, setHumidity] = useState(22);
  const [spreadRes, setSpreadRes] = useState<SpreadSimulationResult | null>(null);

  const runScenario = async (scenario: ScenarioType) => {
    setBusyScenario(scenario);
    try {
      const res = await apiClient.triggerDemoScenario(siteId, scenario);
      await qc.invalidateQueries({ queryKey: ["sites"] });
      await qc.invalidateQueries({ queryKey: ["stats"] });
      await qc.invalidateQueries({ queryKey: ["alerts"] });

      if (scenario === "fire_detected") {
        triggerExtremePulse();
        setSelectedSiteId(siteId);
        const site = sites.find((s) => s.id === siteId);
        if (site) {
          const sp = await apiClient.simulateSpread({
            lat: site.lat,
            lon: site.lon,
            wind_speed_ms: 11,
            wind_dir_deg: 235,
            humidity_pct: 18,
            slope_deg: site.slope_deg,
          });
          setActiveSpread(sp);
        }
      }
      addToast({
        title: `Scenario "${scenario}" complete`,
        description: `Score: ${res.risk.score} (${res.risk.level}) • Alerts: ${res.alerts_created.length}`,
        level: res.risk.level,
        siteId,
      });
    } finally {
      setBusyScenario(null);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    setImagePreview(url);
    const res = await apiClient.detectFire(file, siteId, "exhibition-upload");
    setDetectRes(res);
    await qc.invalidateQueries({ queryKey: ["sites"] });
    await qc.invalidateQueries({ queryKey: ["alerts"] });
  };

  useEffect(() => {
    if (!imagePreview || !canvasRef.current) return;
    const img = new Image();
    img.onload = () => {
      const c = canvasRef.current!;
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      if (detectRes?.boxes) {
        detectRes.boxes.forEach((b) => {
          ctx.strokeStyle = detectRes.confirmed ? "#DC2626" : "#FF5A1F";
          ctx.lineWidth = Math.max(3, img.width / 160);
          ctx.strokeRect(b.x1, b.y1, b.x2 - b.x1, b.y2 - b.y1);
          ctx.fillStyle = detectRes.confirmed ? "#DC2626" : "#FF5A1F";
          ctx.font = `bold ${Math.max(14, Math.round(img.width / 28))}px JetBrains Mono, monospace`;
          ctx.fillText(`${b.label} ${(b.confidence * 100).toFixed(0)}%`, b.x1 + 4, Math.max(20, b.y1 - 6));
        });
      }
    };
    img.src = imagePreview;
  }, [imagePreview, detectRes]);

  const runSpread = async () => {
    const res = await apiClient.simulateSpread({
      lat: origin.lat,
      lon: origin.lon,
      wind_speed_ms: windSpeed,
      wind_dir_deg: windDir,
      humidity_pct: humidity,
      slope_deg: 18,
    });
    setSpreadRes(res);
    setActiveSpread(res);
  };

  return (
    <div className="mx-auto max-w-7xl p-6 sm:p-8 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-fgtext">{t("simulation.title")}</h1>
          <p className="mt-1 text-sm text-fgmuted">
            Drive the full risk, WebSocket, spread, and bilingual alert chain live for exhibition judges.
          </p>
        </div>
        <button
          type="button"
          onClick={() => navigate("/")}
          className="rounded-xl border border-fgborder bg-surface px-4 py-2.5 text-xs font-semibold text-fgtext hover:border-accent/50 shadow-sm"
        >
          View on Command Center →
        </button>
      </div>

      {/* Scenario Controller */}
      <div className="apple-card p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <label className="text-sm font-semibold text-fgtext">Target Site</label>
          <select
            value={siteId}
            onChange={(e) => setSiteId(e.target.value)}
            className="w-full sm:w-96 rounded-xl border border-fgborder bg-elevated px-3.5 py-2.5 text-xs font-medium text-fgtext"
          >
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.district}) — {s.current_risk_score}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <button
            type="button"
            disabled={busyScenario !== null}
            onClick={() => runScenario("normal")}
            className="focus-ring flex items-center justify-center gap-2 rounded-2xl border border-emerald-500/35 bg-emerald-500/12 py-4 text-sm font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 transition-all"
          >
            <CheckCircle className="h-5 w-5" />
            {t("simulation.normal")}
          </button>

          <button
            type="button"
            disabled={busyScenario !== null}
            onClick={() => runScenario("dry_wind")}
            className="focus-ring flex items-center justify-center gap-2 rounded-2xl border border-orange-500/35 bg-orange-500/12 py-4 text-sm font-semibold text-orange-700 dark:text-orange-300 hover:bg-orange-500/20 transition-all"
          >
            <Wind className="h-5 w-5" />
            {t("simulation.dryWind")}
          </button>

          <button
            type="button"
            disabled={busyScenario !== null}
            onClick={() => runScenario("fire_detected")}
            className="focus-ring flex items-center justify-center gap-2 rounded-2xl border border-red-500/45 bg-red-500/15 py-4 text-sm font-semibold text-red-700 dark:text-red-200 hover:bg-red-500/25 shadow-accentGlow transition-all"
          >
            <Flame className="h-5 w-5 text-red-600 dark:text-red-400" />
            {t("simulation.fireDetected")}
          </button>

          <button
            type="button"
            disabled={busyScenario !== null}
            onClick={() => runScenario("reset")}
            className="focus-ring flex items-center justify-center gap-2 rounded-2xl border border-fgborder bg-elevated py-4 text-sm font-semibold text-fgtext hover:bg-black/5 dark:hover:bg-white/10 transition-all"
          >
            <RotateCcw className="h-5 w-5" />
            {t("simulation.reset")}
          </button>
        </div>
      </div>

      {/* Vision Upload & Spread Simulator */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Vision Detection */}
        <div className="apple-card p-6 space-y-5">
          <h2 className="text-base font-semibold text-fgtext">{t("simulation.visionUpload")}</h2>
          {detectRes?.mock && (
            <div className="flex items-center gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs font-semibold text-amber-800 dark:text-amber-200">
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>{t("labels.mockBanner")}</span>
            </div>
          )}

          <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-fgborder bg-elevated/60 p-7 text-center hover:border-accent/60 transition-colors">
            <Upload className="mb-2.5 h-6 w-6 text-accent" />
            <span className="text-xs font-semibold text-fgtext">
              Upload real fire / forest / candle image (confirms on 2 consecutive hits ≥ 0.6)
            </span>
            <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
          </label>

          {imagePreview && (
            <div className="space-y-3">
              <canvas ref={canvasRef} className="max-h-64 w-full rounded-xl object-contain bg-black" />
              {detectRes && (
                <div className="rounded-xl border border-fgborder bg-elevated/60 p-3.5 space-y-2 text-xs font-mono-num">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Prediction: <b>{detectRes.prediction ?? (detectRes.confirmed ? "REAL_FIRE" : "NO_FIRE")}</b>
                    </span>
                    <RiskBadge level={detectRes.confirmed ? "EXTREME" : detectRes.is_real_fire ? "HIGH" : "LOW"} />
                  </div>
                  <div className="flex flex-wrap gap-3 text-[11px] text-fgmuted">
                    <span>is_real_fire: <b className="text-fgtext">{String(detectRes.is_real_fire ?? detectRes.confirmed)}</b></span>
                    <span>is_real_model: <b className="text-fgtext">{String(detectRes.is_real_model ?? !detectRes.mock)}</b></span>
                    <span>provider: <b className="text-fgtext">{detectRes.provider ?? "local"}</b></span>
                    <span>conf: <b className="text-fgtext">{(detectRes.confidence * 100).toFixed(0)}%</b></span>
                    <span>hits: <b className="text-fgtext">{detectRes.consecutive_hits}/2</b></span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Spread Simulator */}
        <div className="apple-card p-6 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-fgtext">{t("simulation.spreadSimulator")}</h2>
            <span className="text-[11px] font-mono-num text-fgmuted">
              {origin.lat.toFixed(4)}, {origin.lon.toFixed(4)}
            </span>
          </div>

          <div className="h-56 overflow-hidden rounded-card border border-fgborder">
            <NepalFireMap
              sites={sites}
              authorities={[]}
              hotspots={[]}
              spread={spreadRes}
              onMapClick={(lat, lon) => setOrigin({ lat, lon })}
            />
          </div>

          <div className="grid grid-cols-3 gap-3 text-xs">
            <div>
              <label className="text-fgmuted">Wind: {windSpeed} m/s</label>
              <input
                type="range"
                min={1}
                max={25}
                step={0.5}
                value={windSpeed}
                onChange={(e) => setWindSpeed(Number(e.target.value))}
                className="w-full accent-[#FF5A1F]"
              />
            </div>
            <div>
              <label className="text-fgmuted">Dir: {windDir}°</label>
              <input
                type="range"
                min={0}
                max={360}
                value={windDir}
                onChange={(e) => setWindDir(Number(e.target.value))}
                className="w-full accent-[#FF5A1F]"
              />
            </div>
            <div>
              <label className="text-fgmuted">RH: {humidity}%</label>
              <input
                type="range"
                min={10}
                max={85}
                value={humidity}
                onChange={(e) => setHumidity(Number(e.target.value))}
                className="w-full accent-[#FF5A1F]"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={runSpread}
            className="w-full rounded-ctrl bg-accent py-2 text-xs font-semibold text-white hover:bg-accent-hover shadow-accentGlow"
          >
            Simulate 30 / 60 / 120 Min Spread
          </button>

          {spreadRes && (
            <div className="rounded-ctrl border border-fgborder bg-elevated/60 p-3 text-[11px] space-y-1">
              <div className="text-fgmuted">{spreadRes.disclaimer}</div>
              <div className="font-semibold text-fgtext">
                Sites in path: {spreadRes.sites_at_risk.map((s) => s.name).join(", ") || "None within 2h cone"}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
