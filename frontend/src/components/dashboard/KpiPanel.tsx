import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Activity, AlertTriangle, ChevronDown, ChevronUp, Cpu, Flame, Search } from "lucide-react";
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
  const [listExpanded, setListExpanded] = useState(true);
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
    <aside className="glass-panel flex flex-col w-full lg:w-[348px] max-h-[56vh] lg:max-h-[calc(100vh-160px)] overflow-hidden">
      {/* Spacious KPI Grid */}
      <div className="grid grid-cols-2 gap-3 border-b border-fgborder p-4">
        {loading ? (
          Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-20" />)
        ) : (
          <>
            <div className="rounded-xl border border-fgborder bg-surface p-3.5">
              <div className="flex items-center justify-between text-[11px] font-medium text-fgmuted">
                <span>{t("kpi.sitesMonitored")}</span>
                <Activity className="h-3.5 w-3.5 text-accent" />
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-2xl font-semibold tracking-tight font-mono-num text-fgtext">
                  {sites.length}
                </span>
                <span className="text-[11px] font-mono-num text-fgmuted">
                  ({urgentCount} urgent)
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-fgborder bg-surface p-3.5">
              <div className="flex items-center justify-between text-[11px] font-medium text-fgmuted">
                <span>{t("kpi.activeAlerts")}</span>
                <AlertTriangle className="h-3.5 w-3.5 text-risk-veryhigh" />
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-2xl font-semibold tracking-tight font-mono-num text-risk-veryhigh">
                  {stats?.active_alerts ?? 0}
                </span>
                <span className="text-[11px] text-fgmuted">open</span>
              </div>
            </div>

            <div className="rounded-xl border border-fgborder bg-surface p-3.5">
              <div className="flex items-center justify-between text-[11px] font-medium text-fgmuted">
                <span>{t("kpi.devicesOnline")}</span>
                <Cpu className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 text-2xl font-semibold tracking-tight font-mono-num text-emerald-600 dark:text-emerald-400">
                {stats?.devices_online ?? 0}
              </div>
            </div>

            <div className="rounded-xl border border-fgborder bg-surface p-3.5">
              <div className="flex items-center justify-between text-[11px] font-medium text-fgmuted">
                <span>{t("kpi.avgRisk")}</span>
                <Flame className="h-3.5 w-3.5 text-accent" />
              </div>
              <div className="mt-2 flex items-baseline gap-1">
                <span className="text-2xl font-semibold tracking-tight font-mono-num text-fgtext">
                  {stats?.avg_risk ?? 0}
                </span>
                <span className="text-xs font-mono-num text-fgmuted">/ 100</span>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Watchlist Header & Search */}
      <div className="flex items-center justify-between gap-2 border-b border-fgborder px-4 py-2.5">
        <div className="flex flex-1 items-center gap-2">
          <Search className="h-3.5 w-3.5 text-fgmuted shrink-0" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t("kpi.riskSortedSites")}
            className="flex-1 bg-transparent text-xs text-fgtext outline-none placeholder:text-fgmuted"
          />
        </div>
        <button
          type="button"
          onClick={() => setListExpanded(!listExpanded)}
          aria-label="Toggle watchlist"
          className="rounded-lg p-1 text-fgmuted hover:bg-elevated hover:text-fgtext"
        >
          {listExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>
      </div>

      {listExpanded && (
        <div className="flex-1 overflow-y-auto divide-y divide-fgborder">
          {loading
            ? Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="p-4">
                  <Skeleton className="h-11 w-full" />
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
                      "focus-ring flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-200 hover:bg-black/[0.03] dark:hover:bg-white/5",
                      active && "bg-accent/10 border-l-[3px] border-l-accent"
                    )}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="truncate text-[13px] font-semibold text-fgtext">{site.name}</div>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-fgmuted">{site.district}</span>
                        <SourceBadge source={site.current_source} />
                      </div>
                    </div>

                    <div className="h-7 w-14 shrink-0">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={siteSparkData(site.current_risk_score, idx)}>
                          <Line
                            type="monotone"
                            dataKey="v"
                            stroke={color}
                            strokeWidth={2}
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
                      <RiskBadge level={site.current_risk_level} className="px-2 py-0 text-[9px]" />
                    </div>
                  </button>
                );
              })}
        </div>
      )}
    </aside>
  );
}
