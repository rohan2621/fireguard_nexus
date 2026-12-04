import React, { useCallback, useEffect, useRef, useState } from "react";
import { Navigate, NavLink, Route, Routes, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  Camera,
  Cpu,
  Flame,
  FlaskConical,
  ShieldAlert,
  Thermometer,
  Usb,
} from "lucide-react";
import { apiClient } from "@/api/client";
import type { Authority, Site } from "@/api/types";
import { RiskBadge } from "@/components/ui/Primitives";
import { useAppStore } from "@/store/useAppStore";
import { DemoCameraPage } from "./demo/DemoCameraPage";
import { DemoThermometerPage } from "./demo/DemoThermometerPage";
import { DemoSmokePage } from "./demo/DemoSmokePage";
import { DemoVoiceAgentPage } from "./demo/DemoVoiceAgentPage";
import { DemoFinalRiskPage } from "./demo/DemoFinalRiskPage";
import { DemoTestPage } from "./demo/DemoTestPage";

interface DemoPageProps {
  authorities?: Authority[];
  sites?: Site[];
}

export function DemoPage({ authorities = [], sites = [] }: DemoPageProps) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const addToast = useAppStore((s) => s.addToast);
  const [siteId, setSiteId] = useState("site-chitwan-kasara");
  const [autoFlowEnabled, setAutoFlowEnabled] = useState(true);
  const [guidedStep, setGuidedStep] = useState<"thermometer" | "smoke" | "final-risk" | null>(null);
  const [flowNote, setFlowNote] = useState<string | null>(null);

  const advanceGuidedStep = useCallback(
    (nextStep: "thermometer" | "smoke" | "final-risk" | null, route: string, reason: string) => {
      setGuidedStep(nextStep);
      setFlowNote(reason);
      navigate(route);
    },
    [navigate]
  );

  const {
    data: readings,
    isError,
    error,
    refetch: refetchReadings,
  } = useQuery({
    queryKey: ["exhibition-readings", siteId],
    queryFn: () => apiClient.getExhibitionReadings(siteId),
    refetchInterval: 3000,
    retry: 1,
  });

  const {
    data: usbPhone,
    isError: usbError,
    refetch: refetchUsb,
  } = useQuery({
    queryKey: ["usb-phone-status"],
    queryFn: () => apiClient.getUsbPhoneStatus(),
    refetchInterval: 8000,
    retry: 0,
  });

  const { data: serialStatus, refetch: refetchSerial } = useQuery({
    queryKey: ["serial-status"],
    queryFn: () => apiClient.getSerialStatus(),
    refetchInterval: 8000,
    retry: 0,
  });

  const { data: eventsData, refetch: refetchEvents } = useQuery({
    queryKey: ["exhibition-events", siteId],
    queryFn: () => apiClient.getExhibitionEvents(siteId, 25),
    refetchInterval: 6000,
    retry: 0,
  });

  const { data: voiceModels } = useQuery({
    queryKey: ["demo-voice-models"],
    queryFn: () => apiClient.getDemoVoiceModels(),
    staleTime: 60000,
    retry: 0,
  });

  // Shared Auto vs Manual Calling + Concerned Authority state across all Demo sub-pages
  const [callMode, setCallMode] = useState<"auto" | "manual">("manual");
  const [authorityName, setAuthorityName] = useState("Joel (Main Authority)");
  const [authorityPhone, setAuthorityPhone] = useState("+9779707189675");
  const hasSyncedUsb = useRef(false);

  useEffect(() => {
    if (usbPhone && !hasSyncedUsb.current) {
      hasSyncedUsb.current = true;
      setCallMode(usbPhone.auto_call.enabled ? "auto" : "manual");
      if (usbPhone.auto_call.phone_number) {
        setAuthorityPhone(usbPhone.auto_call.phone_number);
      }
    }
  }, [usbPhone]);

  const refreshAll = useCallback(() => {
    refetchReadings();
    refetchUsb();
    refetchSerial();
    refetchEvents();
    qc.invalidateQueries({ queryKey: ["alerts"] });
    qc.invalidateQueries({ queryKey: ["sites"] });
  }, [refetchReadings, refetchUsb, refetchSerial, refetchEvents, qc]);

  const handleCallModeChange = async (nextMode: "auto" | "manual") => {
    if (nextMode === "auto" && !authorityPhone.trim()) {
      addToast({
        title: "Enter concerned authority phone number first",
        description: "Type or pick a number before enabling Auto Calling.",
        level: "HIGH",
      });
      return;
    }
    try {
      const res = await apiClient.setDemoUsbAutoCall({
        enabled: nextMode === "auto",
        phone_number: authorityPhone.trim(),
        cooldown_sec: 60,
      });
      setCallMode(res.enabled ? "auto" : "manual");
      await refetchUsb();
      addToast({
        title: res.enabled ? "Auto Calling Enabled" : "Manual Calling Enabled",
        description: res.enabled
          ? `USB SIM will auto-dial ${res.phone_number} when real fire is detected.`
          : "Operator will dial concerned authority manually.",
        level: "INFO",
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to update calling mode";
      addToast({ title: "Calling Mode Error", description: msg, level: "HIGH" });
    }
  };

  const handleAuthorityChange = async (name: string, phone: string) => {
    setAuthorityName(name);
    setAuthorityPhone(phone);
    if (callMode === "auto" && phone.trim().length >= 7) {
      try {
        await apiClient.setDemoUsbAutoCall({
          enabled: true,
          phone_number: phone.trim(),
          cooldown_sec: 60,
        });
      } catch {
        // still typing
      }
    }
  };

  const activeSite = sites.find((s) => s.id === siteId) ?? sites[0];
  const overview = readings?.system_overview;
  const tabs = [
    { to: "/demo/camera", label: "1. Camera", icon: Camera },
    { to: "/demo/thermometer", label: "2. Thermometer", icon: Thermometer },
    { to: "/demo/smoke", label: "3. Smoke", icon: Flame },
    { to: "/demo/voice-agent", label: "4. Voice Agent", icon: Bot },
    { to: "/demo/final-risk", label: "5. Final Risk & Call", icon: ShieldAlert },
    { to: "/demo/test", label: "6. Fire Test", icon: FlaskConical },
  ];

  return (
    <div className="mx-auto max-w-6xl p-5 sm:p-7 space-y-4">
      {isError && (
        <div className="flex items-start gap-3 rounded-[4px] border border-red-500/60 bg-red-950/50 p-4 text-sm">
          <span className="text-red-400 text-lg leading-none">⚠</span>
          <div>
            <p className="font-semibold text-red-400">Backend Unavailable — No Sensor Data</p>
            <p className="text-red-300 mt-0.5">
              {(error as Error)?.message ?? "Cannot reach backend at :8000."} Start the backend server and refresh.
            </p>
            <button
              type="button"
              onClick={refreshAll}
              className="mt-2 text-xs font-semibold text-red-400 underline underline-offset-2 hover:no-underline"
            >
              Retry now
            </button>
          </div>
        </div>
      )}

      {/* Header + Site Picker */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-[4px] bg-emerald-600/20 border border-emerald-500/40 text-emerald-400">
            <Cpu className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-fgtext">
              FireGuard Exhibition Command Suite
            </h1>
            <p className="text-xs text-fgmuted">
              Real-only modular sensor pages, YOLOv8 detection, Voice Agent, and Auto/Manual Authority calling.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setAutoFlowEnabled((v) => !v);
              setGuidedStep(null);
              setFlowNote(null);
            }}
            className={`rounded-[4px] border px-2.5 py-1.5 text-[11px] font-mono-num font-bold transition-colors ${
              autoFlowEnabled
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                : "border-fgborder bg-surface text-fgmuted"
            }`}
            title="Auto-walk Camera → Thermometer → Smoke → Final Risk & Nearest Authority Alert"
          >
            AUTO FLOW: {autoFlowEnabled ? "ON" : "MANUAL"}
          </button>

          {sites.length > 0 && (
            <select
              value={siteId}
              onChange={(e) => setSiteId(e.target.value)}
              className="rounded-[4px] border border-fgborder bg-surface px-2.5 py-1.5 text-xs text-fgtext"
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.district})
                </option>
              ))}
            </select>
          )}

          {readings && (
            <div className="inline-flex items-center gap-2 rounded-[4px] border border-fgborder bg-surface px-2.5 py-1 text-xs">
              <span className="font-mono-num font-bold text-fgtext">{readings.calculated_risk.score} / 100</span>
              <RiskBadge level={readings.calculated_risk.level} />
            </div>
          )}
        </div>
      </div>

      {/* A: System Overview Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-[11px]">
        <div className="rounded-[4px] border border-fgborder bg-surface px-3 py-2">
          <div className="text-fgmuted uppercase text-[10px]">Mode</div>
          <div className="font-mono-num font-bold text-emerald-400 mt-0.5">
            {overview?.operational_status ?? "ONLINE"}
          </div>
        </div>
        <div className="rounded-[4px] border border-fgborder bg-surface px-3 py-2">
          <div className="text-fgmuted uppercase text-[10px]">Arduino Serial</div>
          <div className={`font-mono-num font-bold mt-0.5 ${serialStatus?.connected ? "text-emerald-400" : "text-amber-400"}`}>
            {serialStatus?.connected ? `COM (${serialStatus.port})` : "DISCONNECTED"}
          </div>
        </div>
        <div className="rounded-[4px] border border-fgborder bg-surface px-3 py-2">
          <div className="text-fgmuted uppercase text-[10px]">USB Mobile</div>
          <div className={`font-mono-num font-bold mt-0.5 inline-flex items-center gap-1 ${usbPhone?.connected ? "text-emerald-400" : "text-fgmuted"}`}>
            <Usb className="h-3 w-3" />
            {usbPhone?.connected ? usbPhone.model ?? "CONNECTED" : "STANDBY"}
          </div>
        </div>
        <div className="rounded-[4px] border border-fgborder bg-surface px-3 py-2">
          <div className="text-fgmuted uppercase text-[10px]">AI Vision Model</div>
          <div className={`font-mono-num font-bold mt-0.5 ${overview?.ai?.model_status === "YOLOV8_ONLINE" ? "text-emerald-400" : "text-amber-400"}`}>
            {overview?.ai ? (overview.ai.processing_enabled ? overview.ai.model_status : "PAUSED") : "--"}
          </div>
        </div>
        <div className="rounded-[4px] border border-fgborder bg-surface px-3 py-2 col-span-2 sm:col-span-1">
          <div className="text-fgmuted uppercase text-[10px]">State</div>
          <div className="font-mono-num font-bold text-fgtext mt-0.5 truncate">
            {readings?.calculated_risk.system_state ?? "--"}
          </div>
        </div>
      </div>

      {/* Sub-Section Tabs (One Page Per Sensor / Feature) */}
      <nav
        aria-label="Demo Sub-Sections"
        className="flex flex-wrap gap-2 rounded-[4px] border border-fgborder bg-surface p-1.5"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <NavLink
              key={tab.to}
              to={tab.to}
              className={({ isActive }) =>
                `inline-flex items-center gap-2 rounded-[3px] px-3.5 py-2 text-xs font-semibold transition-colors ${
                  isActive
                    ? "bg-accent text-white"
                    : "text-fgmuted hover:bg-elevated hover:text-fgtext"
                }`
              }
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </NavLink>
          );
        })}
      </nav>

      {/* Guided Flow Status Banner */}
      {flowNote && (
        <div className="flex items-center justify-between gap-3 rounded-[4px] border border-accent/40 bg-accent/10 px-3.5 py-2 text-xs text-fgtext">
          <span className="font-mono-num">{flowNote}</span>
          <button
            type="button"
            onClick={() => {
              setGuidedStep(null);
              setFlowNote(null);
            }}
            className="text-[11px] text-fgmuted hover:text-fgtext underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Active Sub-Page */}
      <Routes>
        <Route index element={<Navigate to="camera" replace />} />
        <Route
          path="camera"
          element={
            <DemoCameraPage
              siteId={siteId}
              sites={sites}
              readings={readings}
              usbPhone={usbPhone}
              usbError={usbError}
              autoFlowEnabled={autoFlowEnabled}
              onSelectSite={setSiteId}
              onAdvanceToThermometer={(reason) =>
                advanceGuidedStep("thermometer", "/demo/thermometer", reason)
              }
              onRefreshAll={refreshAll}
            />
          }
        />
        <Route
          path="thermometer"
          element={
            <DemoThermometerPage
              readings={readings}
              serialStatus={serialStatus}
              autoFlowEnabled={autoFlowEnabled}
              guidedActive={guidedStep === "thermometer"}
              onAdvanceToSmoke={(reason) =>
                advanceGuidedStep("smoke", "/demo/smoke", reason)
              }
              onRefreshAll={refreshAll}
            />
          }
        />
        <Route
          path="smoke"
          element={
            <DemoSmokePage
              readings={readings}
              autoFlowEnabled={autoFlowEnabled}
              guidedActive={guidedStep === "smoke"}
              onAdvanceToFinalRisk={(reason) =>
                advanceGuidedStep("final-risk", "/demo/final-risk", reason)
              }
              onRefreshAll={refreshAll}
            />
          }
        />
        <Route
          path="voice-agent"
          element={
            <DemoVoiceAgentPage
              siteId={siteId}
              readings={readings}
              voiceModels={voiceModels}
              targetPhone={authorityPhone}
              onRefreshAll={refreshAll}
            />
          }
        />
        <Route
          path="final-risk"
          element={
            <DemoFinalRiskPage
              siteId={siteId}
              site={activeSite}
              readings={readings}
              authorities={authorities}
              usbPhone={usbPhone}
              events={eventsData?.events ?? []}
              callMode={callMode}
              authorityPhone={authorityPhone}
              authorityName={authorityName}
              autoFlowTriggered={guidedStep === "final-risk"}
              onGuidedFlowComplete={() => setGuidedStep(null)}
              onChangeCallMode={handleCallModeChange}
              onChangeAuthority={handleAuthorityChange}
              onRefreshAll={refreshAll}
            />
          }
        />
        <Route
          path="test"
          element={
            <DemoTestPage
              siteId={siteId}
              sites={sites}
              readings={readings}
              usbPhone={usbPhone}
              onSelectSite={setSiteId}
              onRefreshAll={refreshAll}
            />
          }
        />
      </Routes>
    </div>
  );
}
