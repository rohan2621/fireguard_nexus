import React, { useEffect, useState } from "react";
import { ArrowRight, Radio, RefreshCw, Thermometer, Usb } from "lucide-react";
import { apiClient } from "@/api/client";
import type { ExhibitionReadings, SerialBridgeStatus } from "@/api/types";
import { useAppStore } from "@/store/useAppStore";

interface Props {
  readings?: ExhibitionReadings;
  serialStatus?: SerialBridgeStatus;
  autoFlowEnabled?: boolean;
  guidedActive?: boolean;
  onAdvanceToSmoke?: (reason: string) => void;
  onRefreshAll: () => void;
}

export function DemoThermometerPage({
  readings,
  serialStatus,
  autoFlowEnabled = false,
  guidedActive = false,
  onAdvanceToSmoke,
  onRefreshAll,
}: Props) {
  const addToast = useAppStore((s) => s.addToast);
  const therm = readings?.thermometer;
  const hasReading = Boolean(therm?.has_reading && therm.temperature_c !== null);

  useEffect(() => {
    if (!guidedActive || !autoFlowEnabled || !onAdvanceToSmoke) return;
    const t = window.setTimeout(() => {
      const label =
        therm?.temperature_c != null
          ? `Thermometer read ${therm.temperature_c.toFixed(1)}°C (${therm.humidity_pct?.toFixed(0) ?? "--"}% RH)`
          : "Thermometer checked";
      onAdvanceToSmoke(`${label} — advancing to MQ-2 Smoke Detector...`);
    }, 2000);
    return () => window.clearTimeout(t);
  }, [guidedActive, autoFlowEnabled, onAdvanceToSmoke, therm?.temperature_c, therm?.humidity_pct]);

  const [selectedPort, setSelectedPort] = useState("");
  const [baud, setBaud] = useState(9600);
  const [busySerial, setBusySerial] = useState(false);

  const [inputTemp, setInputTemp] = useState("");
  const [inputHumidity, setInputHumidity] = useState("");
  const [busyPush, setBusyPush] = useState(false);

  const handleConnectSerial = async () => {
    setBusySerial(true);
    try {
      const res = await apiClient.connectSerialPort(selectedPort || undefined, baud);
      onRefreshAll();
      addToast({ title: `Arduino connected on ${res.port} (${res.baud} baud)`, level: "INFO" });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to connect Arduino COM port";
      addToast({ title: "Arduino Serial Error", description: msg, level: "HIGH" });
    } finally {
      setBusySerial(false);
    }
  };

  const handleDisconnectSerial = async () => {
    setBusySerial(true);
    try {
      await apiClient.disconnectSerialPort();
      onRefreshAll();
      addToast({ title: "Arduino Serial disconnected", level: "INFO" });
    } finally {
      setBusySerial(false);
    }
  };

  const pushRealTelemetry = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = Number(inputTemp);
    const h = Number(inputHumidity);
    if (!Number.isFinite(t) || !Number.isFinite(h)) {
      addToast({ title: "Enter valid numeric Temperature and Humidity values", level: "HIGH" });
      return;
    }
    setBusyPush(true);
    try {
      await apiClient.postTelemetry({
        device_id: "arduino-uno-exhibition",
        temperature_c: t,
        humidity_pct: h,
        wind_speed_ms: therm?.wind_speed_ms ?? 3.0,
      });
      onRefreshAll();
      addToast({
        title: "Thermometer reading recorded",
        description: `${t.toFixed(1)}°C • ${h.toFixed(0)}% RH`,
        level: t >= 32 ? "HIGH" : "INFO",
      });
    } finally {
      setBusyPush(false);
    }
  };

  const tempVal = therm?.temperature_c;
  const humVal = therm?.humidity_pct;
  const intensityPct =
    tempVal !== null && tempVal !== undefined ? Math.min(100, Math.max(0, ((tempVal - 15) / 35) * 100)) : 0;

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="lg:col-span-7 rounded-[4px] border border-fgborder bg-surface p-5 space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Thermometer className="h-4 w-4 text-accent" />
            <h2 className="text-sm font-bold uppercase tracking-wider text-fgtext">
              Thermometer &amp; Humidity Sensor (DHT11 / DHT22)
            </h2>
          </div>
          <span
            className={`rounded-[3px] border px-2.5 py-0.5 text-[10px] font-bold font-mono-num ${
              !hasReading
                ? "border-fgborder bg-elevated text-fgmuted"
                : tempVal! >= (readings?.thresholds?.temp_threshold_c ?? 32)
                  ? "border-red-500/40 bg-red-500/10 text-red-400"
                  : tempVal! >= 29
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-400"
                    : "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
            }`}
          >
            {!hasReading
              ? "NO REAL DATA"
              : tempVal! >= (readings?.thresholds?.temp_threshold_c ?? 32)
                ? "HEAT SPIKE"
                : tempVal! >= 29
                  ? "WARM"
                  : "NORMAL"}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="rounded-[4px] border border-fgborder bg-elevated/60 p-4">
            <div className="text-[11px] uppercase tracking-wider text-fgmuted">Temperature</div>
            <div className="mt-1 text-3xl font-bold font-mono-num text-fgtext">
              {tempVal !== null && tempVal !== undefined ? `${tempVal.toFixed(1)}°C` : "--"}
            </div>
            <div className="text-[11px] font-mono-num text-fgmuted mt-1">
              Threshold: ≥ {readings?.thresholds?.temp_threshold_c ?? 32.0}°C
            </div>
          </div>

          <div className="rounded-[4px] border border-fgborder bg-elevated/60 p-4">
            <div className="text-[11px] uppercase tracking-wider text-fgmuted">Relative Humidity</div>
            <div className="mt-1 text-3xl font-bold font-mono-num text-fgtext">
              {humVal !== null && humVal !== undefined ? `${humVal.toFixed(0)}%` : "--"}
            </div>
            <div className="text-[11px] font-mono-num text-fgmuted mt-1">
              Dry Fuel Threshold: ≤ {readings?.thresholds?.humidity_dry_threshold_pct ?? 45}%
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex justify-between text-xs text-fgmuted font-mono-num">
            <span>Thermal Intensity (15°C – 50°C)</span>
            <span>{hasReading ? `${intensityPct.toFixed(0)}%` : "Awaiting sensor reading"}</span>
          </div>
          <div className="h-3 w-full rounded-[2px] bg-elevated overflow-hidden border border-fgborder">
            <div
              className={`h-full transition-all duration-300 ${
                !hasReading
                  ? "bg-transparent"
                  : tempVal! >= (readings?.thresholds?.temp_threshold_c ?? 32)
                    ? "bg-red-500"
                    : tempVal! >= 29
                      ? "bg-amber-500"
                      : "bg-emerald-500"
              }`}
              style={{ width: `${intensityPct}%` }}
            />
          </div>
        </div>

        <div className="rounded-[4px] border border-fgborder bg-elevated/40 p-3 text-xs font-mono-num text-fgmuted flex flex-wrap items-center justify-between gap-2">
          <span>Device: {therm?.device_id ?? "None connected"}</span>
          <span>
            {therm?.ts ? `Recorded: ${new Date(therm.ts).toLocaleTimeString()}` : "No telemetry posted yet"}
            {therm?.has_reading ? (therm.sensor_fresh ? " • FRESH" : " • STALE") : ""}
          </span>
        </div>

        {onAdvanceToSmoke && (
          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] font-mono-num text-fgmuted">
              {guidedActive && autoFlowEnabled ? "Auto-advancing to Smoke Detector..." : "Step 2 of 4"}
            </span>
            <button
              type="button"
              onClick={() => onAdvanceToSmoke("Proceeding to Smoke Detector check...")}
              className="inline-flex items-center gap-1.5 rounded-[3px] border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-400 hover:bg-emerald-500/20"
            >
              Next: 3. Smoke Detector
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Right Column: Arduino Serial COM Connection + Optional Sensor Submission */}
      <div className="lg:col-span-5 space-y-4">
        <div className="rounded-[4px] border border-fgborder bg-surface p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Usb className="h-4 w-4 text-emerald-400" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-fgtext">
                Arduino Uno USB Serial Link
              </h3>
            </div>
            <button
              type="button"
              onClick={onRefreshAll}
              className="rounded-[3px] border border-fgborder bg-elevated p-1 text-fgmuted hover:text-fgtext"
              title="Scan COM ports"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2 text-xs">
            <select
              value={selectedPort}
              onChange={(e) => setSelectedPort(e.target.value)}
              className="col-span-2 rounded-[3px] border border-fgborder bg-elevated px-2.5 py-1.5 font-mono-num text-fgtext"
            >
              <option value="">
                {serialStatus?.available_ports.length
                  ? `Auto-detect (${serialStatus.available_ports[0].port})`
                  : "No COM ports detected"}
              </option>
              {(serialStatus?.available_ports ?? []).map((p) => (
                <option key={p.port} value={p.port}>
                  {p.port} — {p.description}
                </option>
              ))}
            </select>
            <select
              value={baud}
              onChange={(e) => setBaud(Number(e.target.value))}
              className="rounded-[3px] border border-fgborder bg-elevated px-2 py-1.5 font-mono-num text-fgtext"
            >
              <option value={9600}>9600</option>
              <option value={115200}>115200</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            {serialStatus?.connected ? (
              <button
                type="button"
                disabled={busySerial}
                onClick={handleDisconnectSerial}
                className="flex-1 rounded-[3px] bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                Disconnect ({serialStatus.port})
              </button>
            ) : (
              <button
                type="button"
                disabled={busySerial}
                onClick={handleConnectSerial}
                className="flex-1 rounded-[3px] bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {busySerial ? "Connecting..." : "Connect Arduino Serial"}
              </button>
            )}
          </div>

          <div className="text-[11px] font-mono-num text-fgmuted space-y-0.5">
            <div>
              Status:{" "}
              <b className={serialStatus?.connected ? "text-emerald-400" : "text-fgtext"}>
                {serialStatus?.connected ? `CONNECTED (${serialStatus.port})` : "DISCONNECTED"}
              </b>{" "}
              • Packets: {serialStatus?.packets_received ?? 0}
            </div>
            {serialStatus?.connected &&
              serialStatus.last_reading &&
              serialStatus.last_reading.dht_ok === false && (
                <div className="text-amber-400">
                  Arduino packets arriving (MQ-2={String(serialStatus.last_reading.smoke_raw ?? "--")}), but DHT11 read returned NaN (`dht_ok: false`). Check DHT11 DATA → D2, 5V, GND wiring.
                </div>
              )}
            {serialStatus?.last_error && <div className="text-amber-400">{serialStatus.last_error}</div>}
          </div>
        </div>

        <div className="rounded-[4px] border border-fgborder bg-surface p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-sky-400" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-fgtext">
              Manual Hardware Reading Input
            </h3>
          </div>
          <form onSubmit={pushRealTelemetry} className="space-y-2.5 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                step="0.1"
                min="-10"
                max="80"
                value={inputTemp}
                onChange={(e) => setInputTemp(e.target.value)}
                placeholder="Temp °C (e.g. 34.5)"
                className="rounded-[3px] border border-fgborder bg-elevated px-2.5 py-1.5 font-mono-num text-fgtext"
              />
              <input
                type="number"
                step="1"
                min="1"
                max="100"
                value={inputHumidity}
                onChange={(e) => setInputHumidity(e.target.value)}
                placeholder="Humidity % (e.g. 35)"
                className="rounded-[3px] border border-fgborder bg-elevated px-2.5 py-1.5 font-mono-num text-fgtext"
              />
            </div>
            <button
              type="submit"
              disabled={busyPush}
              className="w-full rounded-[3px] bg-accent px-4 py-2 font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
            >
              {busyPush ? "Posting..." : "Submit Thermometer Reading"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
