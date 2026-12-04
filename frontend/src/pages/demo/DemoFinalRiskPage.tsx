import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  Banknote,
  Camera,
  Check,
  CheckCircle2,
  Flame,
  MapPin,
  MessageSquare,
  PhoneCall,
  RefreshCw,
  ShieldAlert,
  Sliders,
  Thermometer,
  Usb,
} from "lucide-react";
import { apiClient } from "@/api/client";
import type {
  Authority,
  ExhibitionConfig,
  ExhibitionEventItem,
  ExhibitionReadings,
  NotifyNearestAuthorityResult,
  Site,
  SystemVerificationState,
  UsbPhoneStatus,
} from "@/api/types";
import { RiskBadge } from "@/components/ui/Primitives";
import { useAppStore } from "@/store/useAppStore";

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const STATE_STYLES: Record<SystemVerificationState, { badge: string; box: string }> = {
  NORMAL: {
    badge: "border-emerald-500/50 bg-emerald-500/15 text-emerald-400",
    box: "border-emerald-500/35 bg-emerald-500/5",
  },
  IMAGE_WARNING: {
    badge: "border-amber-500/50 bg-amber-500/15 text-amber-400",
    box: "border-amber-500/40 bg-amber-500/10",
  },
  SENSOR_WARNING: {
    badge: "border-amber-500/50 bg-amber-500/15 text-amber-400",
    box: "border-amber-500/40 bg-amber-500/10",
  },
  POSSIBLE_FIRE: {
    badge: "border-orange-500/60 bg-orange-500/15 text-orange-400",
    box: "border-orange-500/45 bg-orange-500/10",
  },
  FIRE_CONFIRMED: {
    badge: "border-red-500/70 bg-red-500/20 text-red-400",
    box: "border-red-500/60 bg-red-500/15",
  },
  SENSOR_OFFLINE: {
    badge: "border-slate-500/50 bg-slate-500/15 text-slate-300",
    box: "border-fgborder bg-elevated/50",
  },
  CAMERA_OFFLINE: {
    badge: "border-slate-500/50 bg-slate-500/15 text-slate-300",
    box: "border-fgborder bg-elevated/50",
  },
  SYSTEM_ERROR: {
    badge: "border-red-500/60 bg-red-500/15 text-red-400",
    box: "border-red-500/50 bg-red-500/10",
  },
};

interface Props {
  siteId: string;
  site?: Site;
  readings?: ExhibitionReadings;
  authorities: Authority[];
  usbPhone?: UsbPhoneStatus;
  events?: ExhibitionEventItem[];
  callMode: "auto" | "manual";
  authorityPhone: string;
  authorityName: string;
  autoFlowTriggered?: boolean;
  onGuidedFlowComplete?: () => void;
  onChangeCallMode: (mode: "auto" | "manual") => void;
  onChangeAuthority: (name: string, phone: string) => void;
  onRefreshAll: () => void;
}

export function DemoFinalRiskPage({
  siteId,
  site,
  readings,
  authorities,
  usbPhone,
  events = [],
  callMode,
  authorityPhone,
  authorityName,
  autoFlowTriggered = false,
  onGuidedFlowComplete,
  onChangeCallMode,
  onChangeAuthority,
  onRefreshAll,
}: Props) {
  const addToast = useAppStore((s) => s.addToast);
  const [busyCall, setBusyCall] = useState(false);
  const [busyEval, setBusyEval] = useState(false);
  const [busyNotify, setBusyNotify] = useState(false);
  const [busyCfg, setBusyCfg] = useState(false);
  const [openUsbSms, setOpenUsbSms] = useState<boolean>(Boolean(usbPhone?.connected));
  const [callStatusNote, setCallStatusNote] = useState<string | null>(null);
  const [notifyResult, setNotifyResult] = useState<NotifyNearestAuthorityResult | null>(null);
  const autoNotifiedRef = React.useRef(false);

  useEffect(() => {
    if (usbPhone?.connected) {
      setOpenUsbSms(true);
    }
  }, [usbPhone?.connected]);

  // Configurable thresholds form state
  const [cfgForm, setCfgForm] = useState<ExhibitionConfig>({
    camera_warn_conf: 0.35,
    camera_confirm_conf: 0.6,
    temp_threshold_c: 32.0,
    humidity_dry_threshold_pct: 45.0,
    smoke_threshold_raw: 300,
    sensor_stale_minutes: 5,
    camera_stale_minutes: 5,
  });
  const cfgSynced = React.useRef(false);
  useEffect(() => {
    if (readings?.thresholds && !cfgSynced.current) {
      cfgSynced.current = true;
      setCfgForm(readings.thresholds);
    }
  }, [readings?.thresholds]);

  const nearestAuthorities = useMemo(() => {
    if (!authorities.length) return [];
    const lat = site?.lat ?? 27.5535;
    const lon = site?.lon ?? 84.3364;
    return [...authorities]
      .map((a) => ({ ...a, distanceKm: haversineKm(lat, lon, a.lat, a.lon) }))
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, 4);
  }, [authorities, site]);

  const risk = readings?.calculated_risk;
  const impact = readings?.impact_estimate;
  const cam = readings?.camera;
  const therm = readings?.thermometer;
  const smoke = readings?.smoke_detector;

  const sendNearestAuthorityMessage = React.useCallback(
    async (opts?: { isAuto?: boolean }) => {
      setBusyNotify(true);
      try {
        const res = await apiClient.notifyNearestAuthority({
          site_id: siteId,
          custom_phone: authorityPhone.trim() || undefined,
          open_usb_sms: openUsbSms,
        });
        setNotifyResult(res);
        setCallStatusNote(
          `Message sent to nearest authority: ${res.nearest_authority.name} (${res.nearest_authority.phone}, ${res.nearest_authority.distance_km} km)`
        );
        onRefreshAll();
        addToast({
          title: opts?.isAuto
            ? `Auto-Messaged Nearest Authority (${res.nearest_authority.name})`
            : `Alert Sent to ${res.nearest_authority.name}`,
          description: `${res.nearest_authority.phone} • ${res.nearest_authority.distance_km} km away`,
          level: "EXTREME",
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to send alert message";
        setCallStatusNote(msg);
        addToast({ title: "Authority Message Error", description: msg, level: "HIGH" });
      } finally {
        setBusyNotify(false);
      }
    },
    [siteId, authorityPhone, openUsbSms, onRefreshAll, addToast]
  );

  useEffect(() => {
    if (!autoFlowTriggered) {
      autoNotifiedRef.current = false;
      return;
    }
    if (autoNotifiedRef.current) return;
    if (!impact) {
      onGuidedFlowComplete?.();
      return;
    }
    autoNotifiedRef.current = true;
    void sendNearestAuthorityMessage({ isAuto: true }).finally(() => {
      onGuidedFlowComplete?.();
    });
  }, [autoFlowTriggered, impact, onGuidedFlowComplete, sendNearestAuthorityMessage]);

  const systemState: SystemVerificationState = risk?.system_state ?? "CAMERA_OFFLINE";
  const stateVisual = STATE_STYLES[systemState] ?? STATE_STYLES.CAMERA_OFFLINE;
  const camPct = cam?.has_reading && cam.confidence !== null ? Math.round(cam.confidence * 100) : null;
  const demoModeActive = readings?.system_overview?.demo_mode ?? true;

  const callConcernedAuthority = async (targetNum?: string, targetName?: string) => {
    const phone = (targetNum ?? authorityPhone).trim();
    const name = (targetName ?? authorityName).trim() || "Concerned Authority";
    if (!phone) {
      addToast({ title: "Enter or select a concerned authority phone number", level: "HIGH" });
      return;
    }
    setBusyCall(true);
    setCallStatusNote(null);
    try {
      const res = await apiClient.placeUsbPhoneCall({
        to_number: phone,
        recipient_name: name,
        site_id: siteId,
        script: `FireGuard Alert! ${systemState} (${risk?.score ?? 0}/100) at ${readings?.site_name ?? siteId}.`,
      });
      setCallStatusNote(`${res.status.toUpperCase()}: ${res.detail}`);
      onRefreshAll();
      addToast({
        title: res.status === "sent" ? `Dialing ${name}` : "USB Call Failed",
        description: res.detail,
        level: res.status === "sent" ? "EXTREME" : "HIGH",
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "USB call failed";
      setCallStatusNote(msg);
      addToast({ title: "Call Dispatch Error", description: msg, level: "HIGH" });
    } finally {
      setBusyCall(false);
    }
  };

  const evaluateAndDispatchRealFire = async () => {
    setBusyEval(true);
    try {
      const res = await apiClient.evaluateExhibition(siteId, {
        allowCameraOnly: true,
        usbCallNumber: callMode === "auto" ? authorityPhone.trim() : undefined,
      });
      setCallStatusNote(`Evaluation: ${res.decision} • Alerts created: ${res.alerts_created.length}`);
      onRefreshAll();
      addToast({
        title: `Final Evaluation: ${res.decision}`,
        description: `${res.alerts_created.length} alert(s) dispatched`,
        level: res.alerts_created.length > 0 ? "EXTREME" : "INFO",
      });
    } finally {
      setBusyEval(false);
    }
  };

  const saveThresholds = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyCfg(true);
    try {
      await apiClient.updateExhibitionConfig(cfgForm);
      onRefreshAll();
      addToast({ title: "Verification thresholds updated", level: "INFO" });
    } finally {
      setBusyCfg(false);
    }
  };

  const toggleDemoMode = async () => {
    const next = !demoModeActive;
    await apiClient.toggleBackendDemoMode(next);
    onRefreshAll();
    addToast({ title: next ? "Demo Mode Enabled" : "Demo Mode Disabled", level: "INFO" });
  };

  return (
    <div className="space-y-5">
      {/* 1. Gathered Real Data Summary Across All Sensor Pages */}
      <div className="grid gap-4 md:grid-cols-3">
        <Link
          to="/demo/camera"
          className="rounded-[4px] border border-fgborder bg-surface p-4 hover:border-accent/50 transition-colors space-y-2"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-fgmuted">
            <span className="inline-flex items-center gap-1.5 text-fgtext">
              <Camera className="h-4 w-4 text-accent" />
              Camera Sensor Page
            </span>
            <span className="font-mono-num text-[10px]">
              {cam?.has_reading ? cam.prediction : "NO DATA"}
            </span>
          </div>
          <div className="text-2xl font-bold font-mono-num text-fgtext">
            {camPct !== null ? `${camPct}%` : "--"}
          </div>
          <div className="text-[11px] font-mono-num text-fgmuted">
            Weight: {risk?.breakdown.camera_pts ?? 0} / {risk?.breakdown.camera_max ?? 0} pts
          </div>
        </Link>

        <Link
          to="/demo/thermometer"
          className="rounded-[4px] border border-fgborder bg-surface p-4 hover:border-accent/50 transition-colors space-y-2"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-fgmuted">
            <span className="inline-flex items-center gap-1.5 text-fgtext">
              <Thermometer className="h-4 w-4 text-accent" />
              Thermometer Page
            </span>
            <span className="font-mono-num text-[10px]">
              {therm?.has_reading ? (therm.heat_spike ? "HEAT SPIKE" : "NORMAL") : "NO DATA"}
            </span>
          </div>
          <div className="text-2xl font-bold font-mono-num text-fgtext">
            {therm?.has_reading && therm.temperature_c !== null ? `${therm.temperature_c.toFixed(1)}°C` : "--"}
            {therm?.has_reading && therm.humidity_pct !== null ? (
              <span className="text-sm font-normal text-fgmuted ml-2">
                {therm.humidity_pct.toFixed(0)}% RH
              </span>
            ) : null}
          </div>
          <div className="text-[11px] font-mono-num text-fgmuted">
            Weight: {risk?.breakdown.thermometer_pts ?? 0} / {risk?.breakdown.thermometer_max ?? 0} pts
          </div>
        </Link>

        <Link
          to="/demo/smoke"
          className="rounded-[4px] border border-fgborder bg-surface p-4 hover:border-accent/50 transition-colors space-y-2"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-fgmuted">
            <span className="inline-flex items-center gap-1.5 text-fgtext">
              <Flame className="h-4 w-4 text-accent" />
              Smoke Detector Page
            </span>
            <span className="font-mono-num text-[10px]">
              {smoke?.has_reading ? (smoke.smoke_detected ? "SMOKE" : "CLEAN") : "NO DATA"}
            </span>
          </div>
          <div className="text-2xl font-bold font-mono-num text-fgtext">
            {smoke?.has_reading && smoke.smoke_raw !== null ? `${smoke.smoke_raw} ADC` : "--"}
          </div>
          <div className="text-[11px] font-mono-num text-fgmuted">
            Weight: {risk?.breakdown.smoke_pts ?? 0} / {risk?.breakdown.smoke_max ?? 0} pts
          </div>
        </Link>
      </div>

      {/* 2. D: Large Fire Detection Status + Concerned Authority Calling */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Fire Detection Status Banner */}
        <div className="lg:col-span-6 rounded-[4px] border border-fgborder bg-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-wider text-fgtext">
                Fire Detection Status &amp; Verdict
              </h2>
              <p className="text-xs text-fgmuted">
                Aggregated from {risk?.active_sensors ?? 0} of 3 active real sensors (zero fake data).
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="text-3xl font-bold font-mono-num text-fgtext">
                {risk?.score ?? 0}
                <span className="text-sm font-normal text-fgmuted"> / 100</span>
              </span>
              <RiskBadge level={risk?.level ?? "LOW"} />
            </div>
          </div>

          <div className={`rounded-[4px] border p-4 space-y-2.5 ${stateVisual.box}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {systemState === "FIRE_CONFIRMED" ? (
                  <ShieldAlert className="h-5 w-5 text-red-400" />
                ) : (
                  <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                )}
                <span className={`rounded-[3px] border px-2.5 py-0.5 text-xs font-bold font-mono-num ${stateVisual.badge}`}>
                  {systemState}
                </span>
              </div>
              <span className="text-[11px] font-mono-num text-fgmuted">
                {risk?.consensus.decision ?? "NO_REAL_SENSOR_DATA"}
              </span>
            </div>

            <p className="text-xs text-fgtext leading-relaxed">
              {risk?.decision_explanation ?? "Awaiting sensor telemetry or camera frames."}
            </p>

            <div className="grid grid-cols-2 gap-2 pt-1 text-[11px] font-mono-num text-fgmuted">
              <div className="rounded-[3px] border border-fgborder bg-surface/60 px-2.5 py-1.5">
                AI Evidence: {cam?.has_reading ? `${camPct}% (${cam.prediction})` : "No camera data"}
              </div>
              <div className="rounded-[3px] border border-fgborder bg-surface/60 px-2.5 py-1.5">
                Sensor Evidence:{" "}
                {therm?.has_reading || smoke?.has_reading
                  ? `${therm?.temperature_c ?? "--"}°C / ${smoke?.smoke_raw ?? "--"} ADC`
                  : "No sensor data"}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busyEval || !risk || risk.active_sensors === 0}
              onClick={evaluateAndDispatchRealFire}
              className="inline-flex items-center gap-1.5 rounded-[3px] bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              {busyEval ? "Evaluating..." : "Commit Final Risk & Dispatch"}
            </button>
            <button
              type="button"
              onClick={onRefreshAll}
              className="inline-flex items-center gap-1.5 rounded-[3px] border border-fgborder bg-elevated px-3 py-2 text-xs font-medium text-fgtext hover:border-accent/50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>

        {/* Concerned Authority & Auto/Manual Tick Control */}
        <div className="lg:col-span-6 rounded-[4px] border border-fgborder bg-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-wider text-fgtext">
                Concerned Authority Calling (USB SIM)
              </h2>
              <p className="text-xs text-fgmuted">
                Tick Auto or Manual calling mode for concerned forest/fire authorities.
              </p>
            </div>
            <span
              className={`inline-flex items-center gap-1 rounded-[3px] border px-2 py-0.5 text-[10px] font-bold font-mono-num ${
                usbPhone?.connected
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                  : "border-fgborder bg-elevated text-fgmuted"
              }`}
            >
              <Usb className="h-3 w-3" />
              {usbPhone?.connected ? usbPhone.model ?? "USB Ready" : "No USB Phone"}
            </span>
          </div>

          {/* Tick Buttons: Auto Calling vs Manual Calling */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => onChangeCallMode("auto")}
              className={`flex items-center gap-2.5 rounded-[4px] border p-3 text-left transition-colors ${
                callMode === "auto"
                  ? "border-accent bg-accent/10 text-fgtext"
                  : "border-fgborder bg-elevated/40 text-fgmuted hover:text-fgtext"
              }`}
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[3px] border ${
                  callMode === "auto"
                    ? "border-accent bg-accent text-white"
                    : "border-fgborder bg-surface"
                }`}
              >
                {callMode === "auto" && <Check className="h-3.5 w-3.5" />}
              </span>
              <div>
                <div className="text-xs font-bold">Auto Calling</div>
                <div className="text-[10px] text-fgmuted">Auto-dials on FIRE_CONFIRMED</div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onChangeCallMode("manual")}
              className={`flex items-center gap-2.5 rounded-[4px] border p-3 text-left transition-colors ${
                callMode === "manual"
                  ? "border-accent bg-accent/10 text-fgtext"
                  : "border-fgborder bg-elevated/40 text-fgmuted hover:text-fgtext"
              }`}
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[3px] border ${
                  callMode === "manual"
                    ? "border-accent bg-accent text-white"
                    : "border-fgborder bg-surface"
                }`}
              >
                {callMode === "manual" && <Check className="h-3.5 w-3.5" />}
              </span>
              <div>
                <div className="text-xs font-bold">Manual Calling</div>
                <div className="text-[10px] text-fgmuted">Dial only when clicked</div>
              </div>
            </button>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-fgmuted">
              Nearest Concerned Authorities
            </div>
            <div className="grid gap-1.5 max-h-32 overflow-y-auto pr-1">
              {nearestAuthorities.map((a) => {
                const picked = authorityPhone === a.phone;
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => onChangeAuthority(a.name, a.phone)}
                    className={`flex items-center justify-between rounded-[3px] border px-2.5 py-1.5 text-left text-xs transition-colors ${
                      picked
                        ? "border-accent bg-accent/10 text-fgtext"
                        : "border-fgborder bg-elevated/50 text-fgmuted hover:text-fgtext"
                    }`}
                  >
                    <span className="truncate font-medium">
                      {a.name} ({a.distanceKm.toFixed(1)} km)
                    </span>
                    <span className="font-mono-num text-[11px] shrink-0 ml-2">{a.phone}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 pt-1 border-t border-fgborder">
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={authorityName}
                onChange={(e) => onChangeAuthority(e.target.value, authorityPhone)}
                placeholder="Concerned Authority Name"
                className="rounded-[3px] border border-fgborder bg-elevated px-2.5 py-1.5 text-xs text-fgtext"
              />
              <input
                type="tel"
                value={authorityPhone}
                onChange={(e) => onChangeAuthority(authorityName, e.target.value)}
                placeholder="Real SIM Number e.g. 98XXXXXXXX"
                className="rounded-[3px] border border-fgborder bg-elevated px-2.5 py-1.5 text-xs font-mono-num text-fgtext"
              />
            </div>

            <button
              type="button"
              disabled={busyCall || !usbPhone?.connected || !authorityPhone.trim()}
              onClick={() => callConcernedAuthority()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-[3px] bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <PhoneCall className="h-4 w-4" />
              {busyCall
                ? "Dialing Concerned Authority..."
                : `Call Concerned Authority Now (${authorityPhone || "enter number"})`}
            </button>
          </div>

          {callStatusNote && (
            <div className="rounded-[3px] border border-accent/30 bg-accent/5 px-3 py-2 text-[11px] font-mono-num text-accent">
              {callStatusNote}
            </div>
          )}

          <div className="pt-2 border-t border-fgborder space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={busyNotify || !impact}
                onClick={() => void sendNearestAuthorityMessage()}
                className="flex-1 inline-flex items-center justify-center gap-2 rounded-[3px] bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                {busyNotify
                  ? "Sending Short SIM SMS..."
                  : usbPhone?.connected
                    ? "Send SIM SMS to Nearest Authority"
                    : "Send Alert Msg to Nearest Authority"}
              </button>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-fgmuted cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={openUsbSms}
                  onChange={(e) => setOpenUsbSms(e.target.checked)}
                  disabled={!usbPhone?.connected}
                  className="rounded border-fgborder"
                />
                <span>Send via Phone SIM</span>
              </label>
            </div>
            {!impact && (
              <div className="text-[11px] text-fgmuted">
                Spread, financial loss, and auto-alert message unlock once fire is detected in camera/sensors.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 2B: Estimated Spread Coverage, Economic Loss & Nearest Authority Dispatch */}
      {impact && (
        <div className="rounded-[4px] border border-red-500/45 bg-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Banknote className="h-5 w-5 text-red-400" />
              <div>
                <h2 className="text-sm font-bold uppercase tracking-wider text-fgtext">
                  Estimated Fire Spread Coverage &amp; Economic Waste
                </h2>
                <p className="text-xs text-fgmuted">
                  Real wind-ellipse projection ({impact.weather_inputs.humidity_pct}% RH via{" "}
                  {impact.weather_inputs.humidity_source}, {impact.weather_inputs.wind_speed_ms} m/s wind,{" "}
                  {impact.weather_inputs.slope_deg}° slope)
                </p>
              </div>
            </div>
            <div className="text-right text-xs font-mono-num">
              <div className="font-bold text-red-400">
                Spread Rate: {impact.head_ros_kmh} km/h ({impact.spread_bearing_deg}°)
              </div>
              <div className="text-fgmuted">
                Nearest Authority: {impact.authorities_nearby[0]?.name ?? "N/A"} (
                {impact.authorities_nearby[0]?.distance_km ?? "--"} km)
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-[4px] border border-fgborder bg-elevated/60 p-3.5 space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-fgmuted">
                Est. Economic Loss (60 min)
              </div>
              <div className="text-2xl font-bold font-mono-num text-red-400">
                {impact.economic_impact.horizon_60m.formatted_npr}
              </div>
              <div className="text-[11px] font-mono-num text-fgmuted">
                ≈ ${impact.economic_impact.horizon_60m.total_usd.toLocaleString()} USD •{" "}
                {impact.economic_impact.horizon_60m.hectares} ha
              </div>
            </div>

            <div className="rounded-[4px] border border-fgborder bg-elevated/60 p-3.5 space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-fgmuted">
                Est. Economic Loss (120 min)
              </div>
              <div className="text-2xl font-bold font-mono-num text-orange-400">
                {impact.economic_impact.horizon_120m.formatted_npr}
              </div>
              <div className="text-[11px] font-mono-num text-fgmuted">
                ≈ ${impact.economic_impact.horizon_120m.total_usd.toLocaleString()} USD •{" "}
                {impact.economic_impact.horizon_120m.hectares} ha
              </div>
            </div>

            <div className="rounded-[4px] border border-fgborder bg-elevated/60 p-3.5 space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-fgmuted">
                Projected Burn Area Coverage
              </div>
              <div className="text-xs font-mono-num text-fgtext space-y-0.5 pt-0.5">
                <div>
                  30m: <b>{impact.horizons["30"]?.area_hectares ?? 0} ha</b> ({impact.horizons["30"]?.head_km ?? 0} km)
                </div>
                <div>
                  60m: <b>{impact.horizons["60"]?.area_hectares ?? 0} ha</b> ({impact.horizons["60"]?.head_km ?? 0} km)
                </div>
                <div>
                  120m: <b>{impact.horizons["120"]?.area_hectares ?? 0} ha</b> ({impact.horizons["120"]?.head_km ?? 0} km)
                </div>
              </div>
            </div>

            <div className="rounded-[4px] border border-fgborder bg-elevated/60 p-3.5 space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-fgmuted">
                60-Min Waste Breakdown
              </div>
              <div className="text-[11px] font-mono-num text-fgmuted space-y-0.5 pt-0.5">
                <div>
                  Timber/Biomass: NPR{" "}
                  {(impact.economic_impact.horizon_60m.timber_loss_npr / 100000).toFixed(2)}L
                </div>
                <div>
                  Ecology/Carbon: NPR{" "}
                  {(impact.economic_impact.horizon_60m.ecology_loss_npr / 100000).toFixed(2)}L
                </div>
                <div>
                  Suppression Ops: NPR{" "}
                  {(impact.economic_impact.horizon_60m.suppression_cost_npr / 100000).toFixed(2)}L
                </div>
              </div>
            </div>
          </div>

          {impact.sites_at_risk.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-fgmuted">
              <MapPin className="h-3.5 w-3.5 text-amber-400" />
              <span className="font-semibold text-fgtext">Zones in spread path:</span>
              {impact.sites_at_risk.slice(0, 5).map((s) => (
                <span
                  key={s.id}
                  className="rounded-[3px] border border-fgborder bg-elevated px-2 py-0.5 font-mono-num"
                >
                  {s.name} ({s.distance_km} km)
                </span>
              ))}
            </div>
          )}

          <div className="text-[11px] text-fgmuted">{impact.economic_impact.methodology}</div>

          {notifyResult && (
            <div className="rounded-[4px] border border-emerald-500/40 bg-emerald-500/10 p-3 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-emerald-400">
                <span>
                  Alert Message Sent to Nearest Authority: {notifyResult.nearest_authority.name} (
                  {notifyResult.nearest_authority.phone} • {notifyResult.nearest_authority.distance_km} km)
                </span>
                <span className="font-mono-num text-[10px]">
                  {notifyResult.alerts_sent[0]?.status.toUpperCase()} ({notifyResult.alerts_sent[0]?.provider})
                </span>
              </div>
              <pre className="whitespace-pre-wrap text-[11px] font-mono-num text-fgtext bg-surface/60 rounded-[3px] p-2.5 border border-fgborder">
                {notifyResult.sms_preview}
              </pre>
              {notifyResult.usb_sms_result && (
                <div className="text-[11px] font-mono-num text-emerald-300">
                  SIM SMS Status: {notifyResult.usb_sms_result.detail}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 3. F: Threshold Controls & E: Real Event History */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="lg:col-span-5 rounded-[4px] border border-fgborder bg-surface p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-accent" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-fgtext">
                Verification Thresholds &amp; Controls
              </h3>
            </div>
            <button
              type="button"
              onClick={toggleDemoMode}
              className={`rounded-[3px] border px-2.5 py-1 text-[10px] font-bold font-mono-num ${
                demoModeActive
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                  : "border-fgborder bg-elevated text-fgmuted"
              }`}
            >
              DEMO MODE: {demoModeActive ? "ON" : "OFF"}
            </button>
          </div>

          <form onSubmit={saveThresholds} className="grid grid-cols-2 gap-2.5 text-xs">
            <label className="space-y-1">
              <span className="text-[11px] text-fgmuted">Cam Warn Conf (0.1-0.95)</span>
              <input
                type="number"
                step="0.05"
                min="0.1"
                max="0.95"
                value={cfgForm.camera_warn_conf}
                onChange={(e) => setCfgForm({ ...cfgForm, camera_warn_conf: Number(e.target.value) })}
                className="w-full rounded-[3px] border border-fgborder bg-elevated px-2.5 py-1.5 font-mono-num text-fgtext"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-fgmuted">Temp Spike (°C)</span>
              <input
                type="number"
                step="0.5"
                min="20"
                max="70"
                value={cfgForm.temp_threshold_c}
                onChange={(e) => setCfgForm({ ...cfgForm, temp_threshold_c: Number(e.target.value) })}
                className="w-full rounded-[3px] border border-fgborder bg-elevated px-2.5 py-1.5 font-mono-num text-fgtext"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-fgmuted">Smoke Threshold (ADC)</span>
              <input
                type="number"
                step="10"
                min="50"
                max="1020"
                value={cfgForm.smoke_threshold_raw}
                onChange={(e) => setCfgForm({ ...cfgForm, smoke_threshold_raw: Number(e.target.value) })}
                className="w-full rounded-[3px] border border-fgborder bg-elevated px-2.5 py-1.5 font-mono-num text-fgtext"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-fgmuted">Sensor Stale (min)</span>
              <input
                type="number"
                min="1"
                max="60"
                value={cfgForm.sensor_stale_minutes}
                onChange={(e) => setCfgForm({ ...cfgForm, sensor_stale_minutes: Number(e.target.value) })}
                className="w-full rounded-[3px] border border-fgborder bg-elevated px-2.5 py-1.5 font-mono-num text-fgtext"
              />
            </label>
            <button
              type="submit"
              disabled={busyCfg}
              className="col-span-2 rounded-[3px] bg-accent px-3 py-2 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
            >
              {busyCfg ? "Saving..." : "Apply Detection Thresholds"}
            </button>
          </form>
        </div>

        <div className="lg:col-span-7 rounded-[4px] border border-fgborder bg-surface p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-400" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-fgtext">
              Real Event History (Camera + Sensors + Alerts)
            </h3>
          </div>
          {events.length === 0 ? (
            <div className="rounded-[4px] border border-fgborder bg-elevated/40 p-6 text-center text-xs text-fgmuted">
              No real detection, sensor, or alert events recorded yet for this site.
            </div>
          ) : (
            <div className="max-h-56 overflow-y-auto divide-y divide-fgborder text-xs">
              {events.map((ev) => (
                <div key={ev.id} className="py-2 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-semibold text-fgtext truncate">{ev.title}</div>
                    <div className="text-[11px] font-mono-num text-fgmuted truncate">{ev.detail}</div>
                  </div>
                  <div className="text-right shrink-0 space-y-0.5">
                    <span className="inline-block rounded-[2px] border border-fgborder bg-elevated px-1.5 py-0.5 text-[10px] font-mono-num font-bold text-fgtext">
                      {ev.status}
                    </span>
                    <div className="text-[10px] font-mono-num text-fgmuted">
                      {new Date(ev.ts).toLocaleTimeString()}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
