import React, { useState } from "react";
import { Camera, MessageSquare, PhoneCall, Radio, Server } from "lucide-react";
import { apiClient } from "@/api/client";
import { useAppStore } from "@/store/useAppStore";

export function SettingsPage({ onModeChange }: { onModeChange: () => void }) {
  const [mockMode, setMockMode] = useState(apiClient.isMockMode());
  const addToast = useAppStore((s) => s.addToast);

  const integrations = [
    {
      name: "SMS Delivery (Sparrow SMS / Twilio)",
      desc: "Send bilingual English + Nepali emergency alerts to verified forest & fire officers.",
      icon: MessageSquare,
    },
    {
      name: "Automated Phone Calls (Twilio Voice)",
      desc: "Place automated voice-script calls to the nearest 2 active response stations.",
      icon: PhoneCall,
    },
    {
      name: "LoRa Gateway (ChirpStack / TTN)",
      desc: "Ingest telemetry from off-grid solar LoRa nodes in deep forest valleys.",
      icon: Radio,
    },
    {
      name: "Camera Streams (RTSP Towers)",
      desc: "Continuous 24/7 watchtower RTSP frame extraction feeding YOLOv8 fire/smoke detection.",
      icon: Camera,
    },
  ];

  const toggleMode = () => {
    const next = !mockMode;
    apiClient.setForceMock(next);
    setMockMode(next);
    onModeChange();
    addToast({
      title: next ? "Switched to Mock Demo Mode" : "Switched to Live Backend API",
      level: "INFO",
    });
  };

  return (
    <div className="mx-auto max-w-4xl p-6 sm:p-8 space-y-6">
      <div>
        <h1 className="text-xl font-bold text-fgtext">Settings & Integrations</h1>
        <p className="text-xs text-fgmuted">
          Data source switching and future production integration seams.
        </p>
      </div>

      {/* Runtime Data Source */}
      <div className="rounded-card border border-fgborder bg-surface p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="rounded-ctrl bg-accent/15 p-2.5 text-accent">
            <Server className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-semibold text-fgtext">Backend Connection Mode</div>
            <div className="text-xs text-fgmuted font-mono-num mt-0.5">
              Target API: {apiClient.getApiUrl()} | Active: {mockMode ? "MOCK MODE" : "LIVE API"}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={toggleMode}
          className="focus-ring rounded-ctrl border border-fgborder bg-elevated px-4 py-2 text-xs font-semibold text-fgtext hover:border-accent/50"
        >
          {mockMode ? "Connect to Live API" : "Switch to Mock Demo"}
        </button>
      </div>

      {/* Integrations Seams */}
      <div className="rounded-card border border-fgborder bg-surface overflow-hidden">
        <div className="border-b border-fgborder px-5 py-3.5">
          <h2 className="text-sm font-semibold text-fgtext">Integrations</h2>
        </div>
        <div className="divide-y divide-fgborder">
          {integrations.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.name} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
                <div className="flex items-start gap-3 max-w-xl">
                  <div className="rounded-ctrl border border-fgborder bg-elevated p-2 text-fgmuted">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-fgtext">{item.name}</span>
                      <span className="rounded-[3px] border border-fgborder bg-elevated px-2 py-0.5 text-[10px] font-medium text-fgmuted">
                        Not connected, coming soon
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-fgmuted">{item.desc}</p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled
                  title="Future roadmap integration — see docs/ROADMAP.md"
                  className="cursor-not-allowed rounded-ctrl border border-fgborder bg-elevated/50 px-3.5 py-1.5 text-xs font-semibold text-fgmuted opacity-60"
                >
                  Connect
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
