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
    <div className="mx-auto max-w-7xl p-4 sm:p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-fgtext">{t("simulation.title")}</h1>
          <p className="text-xs text-fgmuted">
            Drive the full risk, WebSocket, spread, and bilingual alert chain live for exhibition judges.
          </p>
        </div>
        <button
          type="button"
          onClick={() => navigate("/")}
          className="rounded-ctrl border border-fgborder bg-surface px-3.5 py-2 text-xs font-semibold text-fgtext hover:border-accent/50"
        >
          View on Command Center →
        </button>
      </div>

      {/* Scenario Controller */}
      <div className="rounded-card border border-fgborder bg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="text-xs font-semibold text-fgtext">Target Site</label>
          <select
            value={siteId}
            onChange={(e) => setSiteId(e.target.value)}
            className="w-full sm:w-96 rounded-ctrl border border-fgborder bg-elevated px-3 py-2 text-xs text-fgtext"
          >
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.district}) — {s.current_risk_score}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            disabled={busyScenario !== null}
            onClick={() => runScenario("normal")}
            className="focus-ring flex items-center justify-center gap-2 rounded-card border border-emerald-500/40 bg-emerald-500/15 py-4 text-sm font-bold text-emerald-300 hover:bg-emerald-500/25 transition-all"
          >
            <CheckCircle className="h-5 w-5" />
            {t("simulation.normal")}
          </button>

          <button
            type="button"
            disabled={busyScenario !== null}
            onClick={() => runScenario("dry_wind")}
            className="focus-ring flex items-center justify-center gap-2 rounded-card border border-orange-500/40 bg-orange-500/15 py-4 text-sm font-bold text-orange-300 hover:bg-orange-500/25 transition-all"
          >
            <Wind className="h-5 w-5" />
            {t("simulation.dryWind")}
          </button>

          <button
            type="button"
            disabled={busyScenario !== null}
            onClick={() => runScenario("fire_detected")}
            className="focus-ring flex items-center justify-center gap-2 rounded-card border border-red-500/60 bg-red-600/25 py-4 text-sm font-bold text-red-200 hover:bg-red-600/35 shadow-accentGlow transition-all"
          >
            <Flame className="h-5 w-5 text-red-400" />
            {t("simulation.fireDetected")}
          </button>

          <button
            type="button"
            disabled={busyScenario !== null}
            onClick={() => runScenario("reset")}
            className="focus-ring flex items-center justify-center gap-2 rounded-card border border-fgborder bg-elevated py-4 text-sm font-bold text-fgtext hover:border-white/25 transition-all"
          >
            <RotateCcw className="h-5 w-5" />
            {t("simulation.reset")}
          </button>
        </div>
      </div>

      {/* Vision Upload & Spread Simulator */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Vision Detection */}
        <div className="rounded-card border border-fgborder bg-surface p-5 space-y-4">
          <h2 className="text-sm font-bold text-fgtext">{t("simulation.visionUpload")}</h2>
          {detectRes?.mock && (
            <div className="flex items-center gap-2 rounded-ctrl border border-amber-400/40 bg-amber-400/15 px-3 py-2 text-xs font-semibold text-amber-200">
              <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
              <span>{t("labels.mockBanner")}</span>
            </div>
          )}

          <label className="flex cursor-pointer flex-col items-center justify-center rounded-card border border-dashed border-fgborder bg-elevated/50 p-6 text-center hover:border-accent/60 transition-colors">
            <Upload className="mb-2 h-6 w-6 text-accent" />
            <span className="text-xs font-semibold text-fgtext">
              Upload candle / forest fire image (triggers alert on 2 consecutive hits ≥ 0.6)
            </span>
            <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
          </label>

          {imagePreview && (
            <div className="space-y-2">
              <canvas ref={canvasRef} className="max-h-64 w-full rounded-ctrl object-contain bg-black" />
              {detectRes && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-num">
                  <span>
                    Conf: <b>{(detectRes.confidence * 100).toFixed(0)}%</b> • Hits:{" "}
                    <b>{detectRes.consecutive_hits}/2</b>
                  </span>
                  <RiskBadge level={detectRes.confirmed ? "EXTREME" : "HIGH"} />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Spread Simulator */}
        <div className="rounded-card border border-fgborder bg-surface p-5 space-y-4">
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
