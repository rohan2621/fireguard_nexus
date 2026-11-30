import React from "react";
import { Radio } from "lucide-react";
import { useAppStore } from "@/store/useAppStore";

export function LiveTicker() {
  const events = useAppStore((s) => s.tickerEvents);
  const setSelectedSiteId = useAppStore((s) => s.setSelectedSiteId);

  const badgeColor: Record<string, string> = {
    alert: "text-red-700 dark:text-red-400 border-red-500/35 bg-red-500/12",
    detection: "text-orange-700 dark:text-orange-400 border-orange-500/35 bg-orange-500/12",
    risk_update: "text-amber-700 dark:text-amber-300 border-amber-500/35 bg-amber-500/12",
    telemetry: "text-emerald-700 dark:text-emerald-400 border-emerald-500/35 bg-emerald-500/12",
  };

  return (
    <div className="glass-panel flex h-11 items-center gap-3.5 px-4 overflow-hidden">
      <div className="flex shrink-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-accent">
        <Radio className="h-3.5 w-3.5 animate-pulse" />
        <span className="hidden sm:inline">Live Feed</span>
      </div>

      <div className="flex flex-1 items-center gap-3 overflow-x-auto no-scrollbar">
        {events.length === 0 ? (
          <span className="text-xs text-fgmuted">
            Listening for WebSocket telemetry, risk updates, detections, and alerts...
          </span>
        ) : (
          events.slice(0, 10).map((ev, idx) => (
            <button
              key={`${ev.ts}-${idx}`}
              type="button"
              onClick={() => setSelectedSiteId(ev.site_id)}
              className="flex shrink-0 items-center gap-2 rounded-ctrl border border-fgborder bg-surface/80 px-2.5 py-1 text-[11px] hover:border-accent/40 transition-colors"
            >
              <span
                className={`rounded px-1.5 py-0.2 text-[9px] font-bold uppercase font-mono-num border ${
                  badgeColor[ev.type] ?? "text-sky-300 border-sky-400/30 bg-sky-400/10"
                }`}
              >
                {ev.type}
              </span>
              <span className="font-mono-num text-fgtext">{ev.site_id}</span>
              <span className="text-fgmuted font-mono-num">
                {ev.type === "risk_update"
                  ? `${ev.data.score ?? ""} (${ev.data.level ?? ""})`
                  : ev.type === "telemetry"
                  ? `${ev.data.temperature_c ?? ""}°C`
                  : ev.type === "alert"
                  ? `${ev.data.risk_level ?? ""} [${ev.data.status ?? "dry_run"}]`
                  : `${ev.data.confidence ?? ""}`}
              </span>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
