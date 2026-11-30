import React, { useEffect } from "react";
import { Route, Routes } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient, API_BASE_URL } from "@/api/client";
import { connectLiveSocket } from "@/api/wsClient";
import { AppShell } from "@/components/layout/AppShell";
import { ErrorBoundary } from "@/components/ui/ErrorBoundary";
import { useAppStore } from "@/store/useAppStore";
import { CommandCenterPage } from "@/pages/CommandCenterPage";
import { SitesPage } from "@/pages/SitesPage";
import { AlertsPage } from "@/pages/AlertsPage";
import { DevicesPage } from "@/pages/DevicesPage";
import { SimulationPage } from "@/pages/SimulationPage";
import { StreamsPage } from "@/pages/StreamsPage";
import { AuthoritiesPage } from "@/pages/AuthoritiesPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { PhonePage } from "@/pages/PhonePage";
import { DemoPage } from "@/pages/DemoPage";
import { LoginPage } from "@/pages/LoginPage";

export default function App() {
  const qc = useQueryClient();
  const [modeEpoch, setModeEpoch] = React.useState(0);

  const setWsState = useAppStore((s) => s.setWsState);
  const setBackendUnreachable = useAppStore((s) => s.setBackendUnreachable);
  const pushTickerEvent = useAppStore((s) => s.pushTickerEvent);
  const addToast = useAppStore((s) => s.addToast);
  const triggerExtremePulse = useAppStore((s) => s.triggerExtremePulse);
  const setSelectedSiteId = useAppStore((s) => s.setSelectedSiteId);
  const soundEnabled = useAppStore((s) => s.soundEnabled);

  useEffect(() => {
    apiClient.onBackendError(() => {
      setBackendUnreachable(true);
    });
  }, [setBackendUnreachable]);

  const { data: sites = [], isLoading: sitesLoading } = useQuery({
    queryKey: ["sites", modeEpoch],
    queryFn: () => apiClient.listSites(),
    refetchInterval: 15000,
  });

  const { data: stats } = useQuery({
    queryKey: ["stats", modeEpoch],
    queryFn: () => apiClient.getStats(),
    refetchInterval: 10000,
  });

  const { data: authorities = [] } = useQuery({
    queryKey: ["authorities", modeEpoch],
    queryFn: () => apiClient.listAuthorities(),
  });

  const { data: devices = [] } = useQuery({
    queryKey: ["devices", modeEpoch],
    queryFn: () => apiClient.listDevices(),
    refetchInterval: 10000,
  });

  useEffect(() => {
    const disconnect = connectLiveSocket(
      apiClient.isMockMode(),
      API_BASE_URL,
      (ev) => {
        pushTickerEvent(ev);
        if (ev.type === "risk_update" || ev.type === "alert") {
          qc.invalidateQueries({ queryKey: ["sites"] });
          qc.invalidateQueries({ queryKey: ["stats"] });
        }
        if (ev.type === "alert") {
          qc.invalidateQueries({ queryKey: ["alerts"] });
          const lvl = String(ev.data.risk_level ?? "VERY_HIGH");
          if (lvl === "EXTREME") {
            triggerExtremePulse();
            setSelectedSiteId(ev.site_id);
          }
          addToast({
            title: `Fire Alert: ${ev.site_id}`,
            description: `${String(ev.data.recipient ?? "")} [${String(ev.data.status ?? "dry_run")}]`,
            level: lvl === "EXTREME" ? "EXTREME" : "VERY_HIGH",
            siteId: ev.site_id,
          });
          if (ev.data.channel === "call" && typeof ev.data.audio_url === "string") {
            const audio = new Audio(`${API_BASE_URL}${ev.data.audio_url}`);
            audio.play().catch(() => {
              if (soundEnabled && "speechSynthesis" in window) {
                window.speechSynthesis.speak(
                  new SpeechSynthesisUtterance(`Extreme fire alert at ${ev.site_id}. Calling ${String(ev.data.recipient ?? "authorities")}.`)
                );
              }
            });
          } else if (soundEnabled && "speechSynthesis" in window) {
            window.speechSynthesis.speak(
              new SpeechSynthesisUtterance(`Fire alert at ${ev.site_id}. Risk level ${lvl}.`)
            );
          }
        }
      },
      setWsState
    );
    return disconnect;
  }, [modeEpoch, qc, pushTickerEvent, setWsState, addToast, triggerExtremePulse, setSelectedSiteId, soundEnabled]);

  const refreshAll = () => {
    setModeEpoch((e) => e + 1);
    qc.invalidateQueries();
  };

  return (
    <AppShell sites={sites} authorities={authorities} onSwitchToDemo={refreshAll}>
      <ErrorBoundary>
        <Routes>
          <Route
            path="/"
            element={
              <CommandCenterPage
                sites={sites}
                stats={stats}
                authorities={authorities}
                sitesLoading={sitesLoading}
              />
            }
          />
          <Route path="/sites" element={<SitesPage sites={sites} devices={devices} />} />
          <Route path="/alerts" element={<AlertsPage />} />
          <Route path="/devices" element={<DevicesPage devices={devices} sites={sites} />} />
          <Route path="/simulation" element={<SimulationPage sites={sites} />} />
          <Route path="/streams" element={<StreamsPage sites={sites} />} />
          <Route path="/authorities" element={<AuthoritiesPage authorities={authorities} sites={sites} />} />
          <Route path="/settings" element={<SettingsPage onModeChange={refreshAll} />} />
          <Route path="/phone" element={<PhonePage />} />
          <Route path="/demo" element={<DemoPage />} />
          <Route path="/login" element={<LoginPage />} />
        </Routes>
      </ErrorBoundary>
    </AppShell>
  );
}
