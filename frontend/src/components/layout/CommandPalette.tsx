import React, { useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useNavigate } from "react-router-dom";
import { Flame, MapPin, Search, ShieldAlert, X } from "lucide-react";
import type { Site } from "@/api/types";
import { useAppStore } from "@/store/useAppStore";
import { RiskBadge } from "@/components/ui/Primitives";

export function CommandPalette({ sites }: { sites: Site[] }) {
  const open = useAppStore((s) => s.commandPaletteOpen);
  const setOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const setSelectedSiteId = useAppStore((s) => s.setSelectedSiteId);
  const [query, setQuery] = useState("");
  const navigate = useNavigate();

  const quickActions = [
    { label: "Command Center Map", path: "/", hint: "Overview" },
    { label: "Simulation & Demo Mode", path: "/simulation", hint: "Exhibition" },
    { label: "CCTV / Video Streams", path: "/streams", hint: "YouTube / RTSP / MP4" },
    { label: "Phone Demo Sensor Node", path: "/phone", hint: "/phone PWA" },
    { label: "Exhibition Demo", path: "/demo", hint: "Demo Section" },
    { label: "Alerts Timeline", path: "/alerts", hint: "Ack & CSV" },
    { label: "IoT Devices", path: "/devices", hint: "ESP32 & Arduino" },
    { label: "Response Authorities", path: "/authorities", hint: "16 Posts" },
    { label: "Settings & Integrations", path: "/settings", hint: "SMS / LoRa" },
  ];

  const filteredSites = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sites.slice(0, 6);
    return sites
      .filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.district.toLowerCase().includes(q) ||
          s.id.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [sites, query]);

  const filteredActions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return quickActions;
    return quickActions.filter((a) => a.label.toLowerCase().includes(q));
  }, [query]);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-[14%] z-50 w-[92vw] max-w-xl -translate-x-1/2 rounded-card border border-fgborder bg-surface shadow-2xl overflow-hidden">
          <div className="flex items-center gap-3 border-b border-fgborder px-4 py-3">
            <Search className="h-4 w-4 text-fgmuted" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search 30 Nepal forest sites, pages, or commands..."
              className="flex-1 bg-transparent text-sm text-fgtext outline-none placeholder:text-fgmuted"
            />
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-ctrl p-1 text-fgmuted hover:bg-elevated hover:text-fgtext"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="max-h-[60vh] overflow-y-auto p-2 space-y-3">
            {filteredSites.length > 0 && (
              <div>
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-fgmuted">
                  Forest Sites
                </div>
                {filteredSites.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setSelectedSiteId(s.id);
                      navigate("/");
                      setOpen(false);
                    }}
                    className="flex w-full items-center justify-between rounded-ctrl px-3 py-2 text-left text-xs hover:bg-elevated transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-accent" />
                      <span className="truncate font-medium text-fgtext">{s.name}</span>
                      <span className="text-fgmuted">{s.district}</span>
                    </div>
                    <RiskBadge level={s.current_risk_level} />
                  </button>
                ))}
              </div>
            )}

            {filteredActions.length > 0 && (
              <div>
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-fgmuted">
                  Navigation
                </div>
                {filteredActions.map((a) => (
                  <button
                    key={a.path}
                    type="button"
                    onClick={() => {
                      navigate(a.path);
                      setOpen(false);
                    }}
                    className="flex w-full items-center justify-between rounded-ctrl px-3 py-2 text-left text-xs hover:bg-elevated transition-colors"
                  >
                    <div className="flex items-center gap-2.5">
                      {a.path === "/simulation" ? (
                        <Flame className="h-3.5 w-3.5 text-accent" />
                      ) : (
                        <ShieldAlert className="h-3.5 w-3.5 text-fgmuted" />
                      )}
                      <span className="font-medium text-fgtext">{a.label}</span>
                    </div>
                    <span className="font-mono-num text-[11px] text-fgmuted">{a.hint}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
