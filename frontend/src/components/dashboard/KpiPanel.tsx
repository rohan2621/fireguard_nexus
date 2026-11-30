import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Activity, AlertTriangle, Cpu, Flame, Search } from "lucide-react";
import { Line, LineChart, ResponsiveContainer } from "recharts";
import type { Site, StatsSummary } from "@/api/types";
import {
  RISK_COLORS,
  RiskBadge,
  Skeleton,
  SourceBadge,
  cn,
} from "@/components/ui/Primitives";
import { useAppStore } from "@/store/useAppStore";

function siteSparkData(score: number, seed: number) {
  return Array.from({ length: 8 }, (_, i) => ({
    i,
    v: Math.max(5, Math.min(100, score + Math.sin(i + seed) * 7 - (7 - i) * 0.6)),
  }));
}

export function KpiPanel({
  sites,
  stats,
  loading,
}: {
  sites: Site[];
  stats?: StatsSummary;
  loading: boolean;
}) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState("");
  const selectedSiteId = useAppStore((s) => s.selectedSiteId);
  const setSelectedSiteId = useAppStore((s) => s.setSelectedSiteId);

  const sortedSites = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return [...sites]
      .filter((s) => !q || s.name.toLowerCase().includes(q) || s.district.toLowerCase().includes(q))
      .sort((a, b) => b.current_risk_score - a.current_risk_score);
  }, [sites, filter]);

  const urgentCount =
    (stats?.sites_by_level.HIGH ?? 0) +
    (stats?.sites_by_level.VERY_HIGH ?? 0) +
    (stats?.sites_by_level.EXTREME ?? 0);

  return (
    <aside className="glass-panel flex flex-col w-full lg:w-[330px] max-h-[58vh] lg:max-h-[calc(100vh-148px)] overflow-hidden shadow-2xl">
      {/* KPI Grid */}
      <div className="grid grid-cols-2 gap-2 border-b border-fgborder p-3">
        {loading ? (
          Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-16" />)
        ) : (
          <>
            <div className="rounded-ctrl border border-fgborder bg-surface/75 p-2.5">
              <div className="flex items-center justify-between text-[11px] text-fgmuted">
                <span>{t("kpi.sitesMonitored")}</span>
                <Activity className="h-3.5 w-3.5 text-accent" />
              </div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-xl font-bold font-mono-num text-fgtext">{sites.length}</span>
                <span className="text-[10px] font-mono-num text-fgmuted">
                  ({urgentCount} {t("kpi.highRiskSites")})
                </span>
              </div>
            </div>

            <div className="rounded-ctrl border border-fgborder bg-surface/75 p-2.5">
              <div className="flex items-center justify-between text-[11px] text-fgmuted">
                <span>{t("kpi.activeAlerts")}</span>
                <AlertTriangle className="h-3.5 w-3.5 text-risk-veryhigh" />
              </div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-xl font-bold font-mono-num text-risk-veryhigh">
                  {stats?.active_alerts ?? 0}
                </span>
                <span className="text-[10px] text-fgmuted">unacked</span>
              </div>
            </div>

            <div className="rounded-ctrl border border-fgborder bg-surface/75 p-2.5">
              <div className="flex items-center justify-between text-[11px] text-fgmuted">
                <span>{t("kpi.devicesOnline")}</span>
                <Cpu className="h-3.5 w-3.5 text-risk-low" />
              </div>
              <div className="mt-1 text-xl font-bold font-mono-num text-emerald-400">
                {stats?.devices_online ?? 0}
              </div>
            </div>

            <div className="rounded-ctrl border border-fgborder bg-surface/75 p-2.5">
              <div className="flex items-center justify-between text-[11px] text-fgmuted">
                <span>{t("kpi.avgRisk")}</span>
                <Flame className="h-3.5 w-3.5 text-risk-high" />
              </div>
              <div className="mt-1 flex items-baseline gap-1">
                <span className="text-xl font-bold font-mono-num text-fgtext">
                  {stats?.avg_risk ?? 0}
                </span>
                <span className="text-[11px] font-mono-num text-fgmuted">/ 100</span>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Risk distribution bar */}
      {stats && (
        <div className="border-b border-fgborder px-3 py-2">
          <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-elevated">
            {(["EXTREME", "VERY_HIGH", "HIGH", "MODERATE", "LOW"] as const).map((lvl) => {
              const cnt = stats.sites_by_level[lvl] ?? 0;
              const pct = sites.length ? (cnt / sites.length) * 100 : 0;
              if (pct === 0) return null;
              return (
                <div
                  key={lvl}
                  style={{ width: `${pct}%`, backgroundColor: RISK_COLORS[lvl] }}
                  title={`${lvl}: ${cnt}`}
                />
              );
            })}
          </div>
        </div>
      )}

      {/* Search + Priority Watchlist */}
      <div className="flex items-center gap-2 border-b border-fgborder px-3 py-2">
        <Search className="h-3.5 w-3.5 text-fgmuted" />
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={t("kpi.riskSortedSites")}
          className="flex-1 bg-transparent text-xs text-fgtext outline-none placeholder:text-fgmuted"
        />
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-fgborder">
        {loading
          ? Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="p-3">
                <Skeleton className="h-10 w-full" />
              </div>
            ))
          : sortedSites.map((site, idx) => {
              const active = site.id === selectedSiteId;
              const color = RISK_COLORS[site.current_risk_level];
              return (
                <button
                  key={site.id}
                  type="button"
                  onClick={() => setSelectedSiteId(site.id)}
                  className={cn(
                    "focus-ring flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors duration-200 hover:bg-white/5",
                    active && "bg-accent/15 border-l-2 border-l-accent"
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-fgtext">{site.name}</div>
                    <div className="mt-1 flex items-center gap-1.5">
                      <span className="text-[11px] text-fgmuted">{site.district}</span>
                      <SourceBadge source={site.current_source} />
                    </div>
                  </div>

                  <div className="h-6 w-14 shrink-0">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={siteSparkData(site.current_risk_score, idx)}>
                        <Line
                          type="monotone"
                          dataKey="v"
                          stroke={color}
                          strokeWidth={1.75}
                          dot={false}
                          isAnimationActive={false}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>

                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span className="text-xs font-bold font-mono-num" style={{ color }}>
                      {site.current_risk_score.toFixed(0)}
                    </span>
                    <RiskBadge level={site.current_risk_level} className="px-1.5 py-0 text-[9px]" />
                  </div>
                </button>
              );
            })}
      </div>
    </aside>
  );
}
