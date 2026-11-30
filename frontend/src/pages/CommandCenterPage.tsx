import React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Layers } from "lucide-react";
import { apiClient } from "@/api/client";
import type { Authority, Site, StatsSummary } from "@/api/types";
import { NepalFireMap } from "@/components/map/NepalFireMap";
import { KpiPanel } from "@/components/dashboard/KpiPanel";
import { SiteDrawer } from "@/components/dashboard/SiteDrawer";
import { LiveTicker } from "@/components/dashboard/LiveTicker";
import { useAppStore, type MapLayersState } from "@/store/useAppStore";
import { cn } from "@/components/ui/Primitives";

export function CommandCenterPage({
  sites,
  stats,
  authorities,
  sitesLoading,
}: {
  sites: Site[];
  stats?: StatsSummary;
  authorities: Authority[];
  sitesLoading: boolean;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const layers = useAppStore((s) => s.layers);
  const toggleLayer = useAppStore((s) => s.toggleLayer);
  const selectedSiteId = useAppStore((s) => s.selectedSiteId);
  const setSelectedSiteId = useAppStore((s) => s.setSelectedSiteId);
  const activeSpread = useAppStore((s) => s.activeSpread);
  const setActiveSpread = useAppStore((s) => s.setActiveSpread);
  const addToast = useAppStore((s) => s.addToast);
  const triggerExtremePulse = useAppStore((s) => s.triggerExtremePulse);

  const { data: riskGrid } = useQuery({
    queryKey: ["risk-grid", sites.length],
    queryFn: () => apiClient.getRiskGrid("80.0,26.3,88.2,30.5"),
    enabled: layers.heatmap,
    staleTime: 60000,
  });

  const { data: hotspotsData } = useQuery({
    queryKey: ["hotspots"],
    queryFn: () => apiClient.getHotspots("80.0,26.3,88.2,30.5"),
    enabled: layers.hotspots,
    staleTime: 60000,
  });

  const selectedSite = React.useMemo(
    () => sites.find((s) => s.id === selectedSiteId) ?? null,
    [sites, selectedSiteId]
  );

  const handleSimulateSpread = async (site: Site) => {
    const res = await apiClient.simulateSpread({
      lat: site.lat,
      lon: site.lon,
      wind_speed_ms: 8.5,
      wind_dir_deg: 235,
      humidity_pct: 22,
      slope_deg: site.slope_deg,
    });
    setActiveSpread(res);
    useAppStore.getState().setLayer("spread", true);
    addToast({
      title: `Spread simulated for ${site.name}`,
      description: `30/60/120 min polygons rendered. ${res.sites_at_risk.length} site(s) in path.`,
      level: "HIGH",
      siteId: site.id,
    });
  };

  const handleSendTestAlert = async (site: Site) => {
    const res = await apiClient.triggerDemoScenario(site.id, "fire_detected");
    triggerExtremePulse();
    await qc.invalidateQueries({ queryKey: ["sites"] });
    await qc.invalidateQueries({ queryKey: ["stats"] });
    await qc.invalidateQueries({ queryKey: ["alerts"] });
    addToast({
      title: `Test alert triggered: ${site.name}`,
      description: `${res.alerts_created.length} dry_run alert(s) dispatched to nearest authorities.`,
      level: res.risk.level,
      siteId: site.id,
    });
  };

  const layerItems: Array<{ key: keyof MapLayersState; label: string }> = [
    { key: "satellite", label: t("layers.satellite") },
    { key: "heatmap", label: t("layers.heatmap") },
    { key: "hotspots", label: t("layers.hotspots") },
    { key: "authorities", label: t("layers.authorities") },
    { key: "wind", label: t("layers.wind") },
    { key: "spread", label: t("layers.spread") },
  ];

  return (
    <div className="relative h-full w-full overflow-hidden">
      {/* Full-bleed Map */}
      <NepalFireMap
        sites={sites}
        authorities={authorities}
        hotspots={hotspotsData?.hotspots ?? []}
        riskGrid={riskGrid}
        spread={activeSpread}
        onSelectSite={setSelectedSiteId}
      />

      {/* Top-right Layer Toggles */}
      <div className="pointer-events-none absolute right-3 top-3 z-10 flex max-w-[calc(100%-24px)] flex-wrap justify-end gap-1.5">
        <div className="pointer-events-auto glass-panel flex flex-wrap items-center gap-1 p-1.5 shadow-xl">
          <span className="hidden sm:inline-flex items-center gap-1 px-2 text-[11px] font-semibold text-fgmuted">
            <Layers className="h-3.5 w-3.5 text-accent" />
            {t("layers.title")}
          </span>
          {layerItems.map((item) => {
            const on = layers[item.key];
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => toggleLayer(item.key)}
                className={cn(
                  "focus-ring rounded-ctrl px-2.5 py-1 text-[11px] font-medium transition-all duration-200",
                  on
                    ? "bg-accent text-white shadow-accentGlow"
                    : "bg-surface/60 text-fgmuted hover:bg-elevated hover:text-fgtext"
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Left Floating KPI + Watchlist Panel */}
      <div className="pointer-events-none absolute left-3 top-3 z-10 w-[calc(100%-24px)] sm:w-auto">
        <div className="pointer-events-auto">
          <KpiPanel sites={sites} stats={stats} loading={sitesLoading} />
        </div>
      </div>

      {/* Right Floating Site Detail Drawer */}
      <SiteDrawer
        site={selectedSite}
        authorities={authorities}
        onClose={() => setSelectedSiteId(null)}
        onSimulateSpread={handleSimulateSpread}
        onSendTestAlert={handleSendTestAlert}
      />

      {/* Bottom Floating Live WebSocket Ticker */}
      <div className="pointer-events-none absolute bottom-3 left-3 right-3 z-10">
        <div className="pointer-events-auto">
          <LiveTicker />
        </div>
      </div>
    </div>
  );
}
