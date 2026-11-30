import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Battery, Copy, Cpu, Plus, Wifi, WifiOff, X } from "lucide-react";
import { apiClient, DEFAULT_DEVICE_KEY } from "@/api/client";
import type { Device, Site } from "@/api/types";
import { EmptyState, SimulatedBadge } from "@/components/ui/Primitives";
import { useAppStore } from "@/store/useAppStore";

export function DevicesPage({ devices, sites }: { devices: Device[]; sites: Site[] }) {
  const qc = useQueryClient();
  const addToast = useAppStore((s) => s.addToast);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    id: "esp32-node-new",
    site_id: sites[0]?.id ?? "site-chitwan-kasara",
    name: "ESP32 Solar Weather Node",
    simulated: false,
  });

  const espPayloadExample = JSON.stringify(
    {
      device_id: form.id,
      temperature_c: 32.4,
      humidity_pct: 36.0,
      wind_speed_ms: 4.8,
      battery_pct: 94.0,
    },
    null,
    2
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiClient.createDevice(form);
    await qc.invalidateQueries({ queryKey: ["devices"] });
    setModalOpen(false);
    addToast({ title: `Registered device ${form.id}`, level: "INFO" });
  };

  const copyText = (text: string, label: string) => {
    navigator.clipboard?.writeText(text);
    addToast({ title: `Copied ${label}`, level: "INFO" });
  };

  return (
    <div className="mx-auto max-w-7xl p-6 sm:p-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-fgtext">IoT Sensor Nodes</h1>
          <p className="text-xs text-fgmuted">
            ESP32, Arduino Uno Exhibition, and simulated sensor nodes posting to /api/v1/telemetry.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="focus-ring inline-flex items-center gap-2 rounded-ctrl bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover shadow-accentGlow"
        >
          <Plus className="h-4 w-4" />
          Add Device
        </button>
      </div>

      {devices.length === 0 ? (
        <EmptyState icon={Cpu} title="No devices registered" description="Add an ESP32 or Arduino sensor node." />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {devices.map((d) => (
            <div
              key={d.id}
              className="rounded-card border border-fgborder bg-surface p-4 flex flex-col justify-between space-y-3"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-fgtext">{d.name}</div>
                    <div className="font-mono-num text-[11px] text-fgmuted">{d.id}</div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {d.simulated && <SimulatedBadge />}
                    <span
                      className={`inline-flex items-center gap-1 rounded-[3px] px-2 py-0.5 text-[10px] font-bold uppercase font-mono-num ${
                        d.online
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30"
                          : "bg-red-500/15 text-red-700 dark:text-red-400 border border-red-500/30"
                      }`}
                    >
                      {d.online ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                      {d.online ? "ONLINE" : "OFFLINE"}
                    </span>
                  </div>
                </div>

                <div className="text-xs text-fgmuted">
                  Site: <span className="font-mono-num text-fgtext">{d.site_id}</span>
                </div>

                {d.last_readings && (
                  <div className="grid grid-cols-3 gap-2 rounded-ctrl border border-fgborder bg-elevated/60 p-2 text-center font-mono-num text-[11px]">
                    <div>
                      <div className="text-fgmuted text-[10px]">Temp</div>
                      <div className="font-semibold text-fgtext">{d.last_readings.temperature_c}°C</div>
                    </div>
                    <div>
                      <div className="text-fgmuted text-[10px]">RH</div>
                      <div className="font-semibold text-fgtext">{d.last_readings.humidity_pct}%</div>
                    </div>
                    <div>
                      <div className="text-fgmuted text-[10px]">Wind</div>
                      <div className="font-semibold text-fgtext">{d.last_readings.wind_speed_ms}m/s</div>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-fgborder pt-2.5 text-[11px] font-mono-num text-fgmuted">
                <span className="inline-flex items-center gap-1">
                  <Battery className="h-3.5 w-3.5 text-emerald-400" />
                  {d.battery_pct != null ? `${d.battery_pct.toFixed(0)}%` : "--"}
                </span>
                <span>
                  {d.last_seen_at ? new Date(d.last_seen_at).toLocaleTimeString() : "Never seen"}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-card border border-fgborder bg-surface p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-fgtext">Register Hardware Node</h2>
              <button type="button" onClick={() => setModalOpen(false)} className="text-fgmuted">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <input
                required
                value={form.id}
                onChange={(e) => setForm({ ...form, id: e.target.value })}
                placeholder="Device ID"
                className="w-full rounded-ctrl border border-fgborder bg-elevated px-3 py-2 text-xs font-mono-num text-fgtext"
              />
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Device Name"
                className="w-full rounded-ctrl border border-fgborder bg-elevated px-3 py-2 text-xs text-fgtext"
              />
              <select
                value={form.site_id}
                onChange={(e) => setForm({ ...form, site_id: e.target.value })}
                className="w-full rounded-ctrl border border-fgborder bg-elevated px-3 py-2 text-xs text-fgtext"
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>

              <div className="rounded-ctrl border border-fgborder bg-elevated p-3 space-y-2 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-fgtext">X-Device-Key Header</span>
                  <button
                    type="button"
                    onClick={() => copyText(DEFAULT_DEVICE_KEY, "X-Device-Key")}
                    className="inline-flex items-center gap-1 text-accent hover:underline"
                  >
                    <Copy className="h-3 w-3" /> Copy Key
                  </button>
                </div>
                <code className="block font-mono-num text-emerald-400">{DEFAULT_DEVICE_KEY}</code>

                <div className="flex items-center justify-between pt-1">
                  <span className="font-semibold text-fgtext">ESP32 JSON Payload</span>
                  <button
                    type="button"
                    onClick={() => copyText(espPayloadExample, "ESP32 Payload")}
                    className="inline-flex items-center gap-1 text-accent hover:underline"
                  >
                    <Copy className="h-3 w-3" /> Copy JSON
                  </button>
                </div>
                <pre className="overflow-x-auto rounded bg-bg p-2 font-mono-num text-[10px] text-fgmuted">
                  {espPayloadExample}
                </pre>
              </div>

              <button
                type="submit"
                className="w-full rounded-ctrl bg-accent py-2 text-xs font-semibold text-white hover:bg-accent-hover"
              >
                Create Device
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
