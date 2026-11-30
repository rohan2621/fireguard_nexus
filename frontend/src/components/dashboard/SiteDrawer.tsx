import React from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { motion, AnimatePresence } from "framer-motion";
import {
  Droplets,
  Flame,
  History,
  PhoneCall,
  Thermometer,
  Wind,
  X,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiClient } from "@/api/client";
import { haversineKm } from "@/api/mockData";
import type { Authority, Site } from "@/api/types";
import {
  RISK_COLORS,
  RiskBadge,
  Skeleton,
  SourceBadge,
  cn,
} from "@/components/ui/Primitives";
import { useAppStore } from "@/store/useAppStore";

function RiskGauge({ score, level }: { score: number; level: Site["current_risk_level"] }) {
  const radius = 40;
  const circ = 2 * Math.PI * radius;
  const offset = circ - (Math.min(100, Math.max(0, score)) / 100) * circ;
  const color = RISK_COLORS[level];

  return (
    <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
      <svg className="h-24 w-24 -rotate-90" viewBox="0 0 96 96">
        <circle cx="48" cy="48" r={radius} stroke="var(--fg-border)" strokeWidth="8" fill="none" />
        <circle
          cx="48"
          cy="48"
          r={radius}
          stroke={color}
          strokeWidth="8"
          strokeLinecap="round"
          fill="none"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          style={{ transition: "stroke-dashoffset 400ms ease, stroke 200ms ease" }}
        />
      </svg>
      <div className="absolute flex flex-col items-center">
        <span className="text-xl font-bold font-mono-num text-fgtext">{score.toFixed(0)}</span>
        <span className="text-[9px] uppercase tracking-wider text-fgmuted">/ 100</span>
      </div>
    </div>
  );
}

export function SiteDrawer({
  site,
  authorities,
  onClose,
  onSimulateSpread,
  onSendTestAlert,
}: {
  site: Site | null;
  authorities: Authority[];
  onClose: () => void;
  onSimulateSpread: (site: Site) => void;
  onSendTestAlert: (site: Site) => void;
}) {
  const { t } = useTranslation();

  const { data: risk, isLoading: riskLoading } = useQuery({
    queryKey: ["site-risk", site?.id],
    queryFn: () => apiClient.getSiteRisk(site!.id),
    enabled: Boolean(site),
    refetchInterval: 10000,
  });

  const { data: history } = useQuery({
    queryKey: ["site-history", site?.id],
    queryFn: () => apiClient.getSiteHistory(site!.id, 24),
    enabled: Boolean(site),
  });

  const { data: forecast } = useQuery({
    queryKey: ["site-forecast", site?.id],
    queryFn: () => apiClient.getSiteForecast(site!.id),
    enabled: Boolean(site),
  });

  const nearestAuthorities = React.useMemo(() => {
    if (!site) return [];
    return [...authorities]
      .filter((a) => a.active)
      .map((a) => ({ ...a, distanceKm: haversineKm(site.lat, site.lon, a.lat, a.lon) }))
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, 2);
  }, [site, authorities]);

  const latestReading = history?.[history.length - 1];
  const [showFullHistory, setShowFullHistory] = React.useState(false);
  const callBarOpen = useAppStore((s) => s.callBarOpen);

  return (
    <AnimatePresence>
      {site && (
        <motion.aside
          initial={{ x: 420, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: 420, opacity: 0 }}
          transition={{ duration: 0.22 }}
          className={cn(
            "glass-panel fixed top-20 bottom-20 z-20 flex w-[92vw] sm:w-[400px] flex-col overflow-hidden",
            callBarOpen ? "right-4 lg:right-[332px]" : "right-4"
          )}
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-3 border-b border-fgborder p-5">
            <div className="min-w-0">
              <h2 className="truncate text-base font-semibold tracking-tight text-fgtext">{site.name}</h2>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-fgmuted font-mono-num">
                <span>{site.district}</span>
                <span>•</span>
                <span>
                  {site.lat.toFixed(4)}, {site.lon.toFixed(4)}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close drawer"
              className="focus-ring rounded-xl p-1.5 text-fgmuted hover:bg-elevated hover:text-fgtext"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {/* Risk Gauge & Badges */}
            <div className="flex items-center gap-4 rounded-2xl border border-fgborder bg-surface p-4">
              <RiskGauge score={risk?.score ?? site.current_risk_score} level={risk?.level ?? site.current_risk_level} />
              <div className="flex-1 space-y-2.5">
                <RiskBadge level={risk?.level ?? site.current_risk_level} />
                <div className="flex flex-wrap items-center gap-2">
                  <SourceBadge source={risk?.source ?? site.current_source} />
                  <span className="rounded-md border border-fgborder bg-elevated px-2 py-0.5 text-[10px] font-mono-num text-fgmuted">
                    {t("drawer.modelLabel")}: {risk?.model ?? "rules-v1"}
                  </span>
                </div>
                <div className="text-[11px] text-fgmuted">
                  Mode: <span className="font-mono-num font-semibold text-fgtext uppercase">{site.data_mode}</span> • Elev:{" "}
                  <span className="font-mono-num font-semibold text-fgtext">{site.elevation_m}m</span>
                </div>
              </div>
            </div>

            {/* Live Reading Tiles */}
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-xl border border-fgborder bg-surface p-3">
                <div className="flex items-center gap-1.5 text-[11px] text-fgmuted">
                  <Thermometer className="h-3.5 w-3.5 text-accent" />
                  <span>Temp</span>
                </div>
                <div className="mt-1.5 text-base font-bold font-mono-num text-fgtext">
                  {latestReading ? `${latestReading.temperature_c}°C` : "--"}
                </div>
              </div>
              <div className="rounded-xl border border-fgborder bg-surface p-3">
                <div className="flex items-center gap-1.5 text-[11px] text-fgmuted">
                  <Droplets className="h-3.5 w-3.5 text-sky-500" />
                  <span>Humidity</span>
                </div>
                <div className="mt-1.5 text-base font-bold font-mono-num text-fgtext">
                  {latestReading ? `${latestReading.humidity_pct}%` : "--"}
                </div>
              </div>
              <div className="rounded-xl border border-fgborder bg-surface p-3">
                <div className="flex items-center gap-1.5 text-[11px] text-fgmuted">
                  <Wind className="h-3.5 w-3.5 text-emerald-500" />
                  <span>Wind</span>
                </div>
                <div className="mt-1.5 text-base font-bold font-mono-num text-fgtext">
                  {latestReading ? `${latestReading.wind_speed_ms} m/s` : "--"}
                </div>
              </div>
            </div>

            {/* Why this score */}
            <div className="rounded-2xl border border-fgborder bg-surface p-4">
              <div className="mb-3 text-xs font-semibold text-fgtext">{t("drawer.whyThisScore")}</div>
              {riskLoading ? (
                <div className="space-y-2.5">
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-4/5" />
                </div>
              ) : (
                <div className="space-y-2.5">
                  {(risk?.factors ?? []).map((f) => {
                    const pct = Math.min(100, Math.max(4, (f.contribution / 25) * 100));
                    return (
                      <div key={f.name} className="text-[11px]">
                        <div className="flex justify-between font-mono-num">
                          <span className="text-fgmuted">{f.name}</span>
                          <span className="font-medium text-fgtext">
                            {String(f.value)} (+{f.contribution})
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-elevated">
                          <div
                            className="h-full rounded-full bg-accent transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 24h Trend Chart */}
            <div className="rounded-2xl border border-fgborder bg-surface p-4">
              <div className="mb-3 flex items-center justify-between text-xs font-semibold text-fgtext">
                <span>{t("drawer.history24h")}</span>
                <button
                  type="button"
                  onClick={() => setShowFullHistory(!showFullHistory)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
                >
                  <History className="h-3 w-3" />
                  {t("drawer.viewHistory")}
                </button>
              </div>
              <div className="h-28 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={(history ?? []).slice(-18)}>
                    <XAxis dataKey="ts" hide />
                    <YAxis hide domain={["auto", "auto"]} />
                    <Tooltip
                      contentStyle={{
                        background: "var(--fg-surface)",
                        border: "1px solid var(--fg-border)",
                        borderRadius: "10px",
                        fontSize: 11,
                        color: "var(--fg-text)",
                      }}
                      labelFormatter={(v) => new Date(String(v)).toLocaleTimeString()}
                    />
                    <Area
                      type="monotone"
                      dataKey="temperature_c"
                      name="Temp °C"
                      stroke="#FF5A1F"
                      fill="rgba(255,90,31,0.16)"
                      strokeWidth={2}
                    />
                    <Area
                      type="monotone"
                      dataKey="humidity_pct"
                      name="RH %"
                      stroke="#0284C7"
                      fill="rgba(2,132,199,0.12)"
                      strokeWidth={1.5}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              {showFullHistory && history && (
                <div className="mt-3 max-h-28 overflow-y-auto text-[10px] font-mono-num text-fgmuted space-y-1">
                  {history.slice(-8).reverse().map((h) => (
                    <div key={h.id} className="flex justify-between">
                      <span>{new Date(h.ts).toLocaleTimeString()}</span>
                      <span>
                        {h.temperature_c}°C / {h.humidity_pct}% / {h.wind_speed_ms}m/s
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 48h Forecast */}
            {forecast && forecast.forecast_48h.length > 0 && (
              <div className="rounded-2xl border border-fgborder bg-surface p-4">
                <div className="mb-3 text-xs font-semibold text-fgtext">{t("drawer.forecast48h")}</div>
                <div className="h-24 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={forecast.forecast_48h.slice(0, 16)}>
                      <XAxis dataKey="time" hide />
                      <YAxis hide />
                      <Tooltip
                        contentStyle={{
                          background: "var(--fg-surface)",
                          border: "1px solid var(--fg-border)",
                          borderRadius: "10px",
                          fontSize: 11,
                          color: "var(--fg-text)",
                        }}
                        labelFormatter={(v) => new Date(String(v)).toLocaleString()}
                      />
                      <Line type="monotone" dataKey="temperature_c" name="Temp °C" stroke="#F97316" dot={false} strokeWidth={2} />
                      <Line type="monotone" dataKey="humidity_pct" name="RH %" stroke="#16A34A" dot={false} strokeWidth={1.5} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {/* Nearest Authorities */}
            <div className="rounded-2xl border border-fgborder bg-surface p-4">
              <div className="mb-3 text-xs font-semibold text-fgtext">{t("drawer.nearestAuthorities")}</div>
              <div className="space-y-2.5">
                {nearestAuthorities.map((a) => (
                  <div key={a.id} className="flex items-center justify-between text-xs">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-fgtext">{a.name}</div>
                      <div className="font-mono-num text-[11px] text-fgmuted">{a.phone}</div>
                    </div>
                    <span className="shrink-0 rounded-lg bg-elevated px-2.5 py-1 font-mono-num text-[11px] font-medium text-fgtext">
                      {a.distanceKm.toFixed(1)} km
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Actions Footer */}
          <div className="grid grid-cols-2 gap-3 border-t border-fgborder p-4 bg-surface/95">
            <button
              type="button"
              onClick={() => onSimulateSpread(site)}
              className="focus-ring inline-flex items-center justify-center gap-1.5 rounded-xl border border-fgborder bg-elevated px-3.5 py-2.5 text-xs font-semibold text-fgtext hover:border-accent/50 transition-colors"
            >
              <Flame className="h-3.5 w-3.5 text-accent" />
              {t("drawer.simulateSpread")}
            </button>
            <button
              type="button"
              onClick={() => onSendTestAlert(site)}
              className="focus-ring inline-flex items-center justify-center gap-1.5 rounded-xl bg-accent px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-accent-hover shadow-accentGlow transition-colors"
            >
              <PhoneCall className="h-3.5 w-3.5" />
              {t("drawer.sendTestAlert")}
            </button>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
