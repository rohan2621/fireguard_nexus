import React, { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowUpDown, MapPin, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { apiClient } from "@/api/client";
import type { DataMode, Device, Site } from "@/api/types";
import { NepalFireMap } from "@/components/map/NepalFireMap";
import {
  EmptyState,
  RiskBadge,
  SimulatedBadge,
  SourceBadge,
} from "@/components/ui/Primitives";
import { useAppStore } from "@/store/useAppStore";

export function SitesPage({ sites, devices }: { sites: Site[]; devices: Device[] }) {
  const qc = useQueryClient();
  const addToast = useAppStore((s) => s.addToast);
  const [search, setSearch] = useState("");
  const [levelFilter, setLevelFilter] = useState("ALL");
  const [sortAsc, setSortAsc] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: "",
    district: "Chitwan",
    province: "Bagmati",
    lat: 27.62,
    lon: 84.42,
    elevation_m: 350,
    slope_deg: 15,
    data_mode: "hybrid" as DataMode,
  });

  const simSiteIds = useMemo(
    () => new Set(devices.filter((d) => d.simulated).map((d) => d.site_id)),
    [devices]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...sites]
      .filter(
        (s) =>
          (levelFilter === "ALL" || s.current_risk_level === levelFilter) &&
          (!q || s.name.toLowerCase().includes(q) || s.district.toLowerCase().includes(q))
      )
      .sort((a, b) =>
        sortAsc ? a.current_risk_score - b.current_risk_score : b.current_risk_score - a.current_risk_score
      );
  }, [sites, search, levelFilter, sortAsc]);

  const handleModeChange = async (site: Site, mode: DataMode) => {
    await apiClient.updateSite(site.id, { data_mode: mode });
    await qc.invalidateQueries({ queryKey: ["sites"] });
    addToast({ title: `${site.name} mode -> ${mode}`, level: "INFO" });
  };

  const openCreate = () => {
    setEditingId(null);
    setForm({
      name: "",
      district: "Chitwan",
      province: "Bagmati",
      lat: 27.62,
      lon: 84.42,
      elevation_m: 350,
      slope_deg: 15,
      data_mode: "hybrid",
    });
    setModalOpen(true);
  };

  const openEdit = (site: Site) => {
    setEditingId(site.id);
    setForm({
      name: site.name,
      district: site.district,
      province: site.province,
      lat: site.lat,
      lon: site.lon,
      elevation_m: site.elevation_m,
      slope_deg: site.slope_deg,
      data_mode: site.data_mode,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    if (editingId) {
      await apiClient.updateSite(editingId, form);
      addToast({ title: `Updated ${form.name}`, level: "INFO" });
    } else {
      await apiClient.createSite(form);
      addToast({ title: "Site created", level: "INFO" });
    }
    await qc.invalidateQueries({ queryKey: ["sites"] });
    setModalOpen(false);
    setEditingId(null);
  };

  const handleDelete = async (site: Site) => {
    await apiClient.deleteSite(site.id);
    await qc.invalidateQueries({ queryKey: ["sites"] });
    addToast({ title: `Deleted ${site.name}`, level: "INFO" });
  };

  return (
    <div className="mx-auto max-w-7xl p-6 sm:p-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-fgtext">Monitored Forest Sites</h1>
          <p className="text-xs text-fgmuted">
            Manage hybrid sensor + satellite fallback modes across {sites.length} Nepal stations.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="focus-ring inline-flex items-center gap-2 rounded-ctrl bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover shadow-accentGlow"
        >
          <Plus className="h-4 w-4" />
          Add Site
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-card border border-fgborder bg-surface p-3">
        <div className="flex flex-1 min-w-[200px] items-center gap-2 rounded-ctrl border border-fgborder bg-elevated px-3 py-1.5">
          <Search className="h-3.5 w-3.5 text-fgmuted" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by site or district..."
            className="flex-1 bg-transparent text-xs text-fgtext outline-none placeholder:text-fgmuted"
          />
        </div>

        <select
          value={levelFilter}
          onChange={(e) => setLevelFilter(e.target.value)}
          className="rounded-ctrl border border-fgborder bg-elevated px-3 py-1.5 text-xs text-fgtext outline-none"
        >
          <option value="ALL">All Risk Levels</option>
          <option value="EXTREME">EXTREME</option>
          <option value="VERY_HIGH">VERY HIGH</option>
          <option value="HIGH">HIGH</option>
          <option value="MODERATE">MODERATE</option>
          <option value="LOW">LOW</option>
        </select>

        <button
          type="button"
          onClick={() => setSortAsc(!sortAsc)}
          className="inline-flex items-center gap-1.5 rounded-ctrl border border-fgborder bg-elevated px-3 py-1.5 text-xs text-fgtext hover:border-white/20"
        >
          <ArrowUpDown className="h-3.5 w-3.5" />
          Score {sortAsc ? "↑" : "↓"}
        </button>
      </div>

      {/* Table */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={MapPin}
          title="No matching sites"
          description="Adjust your search filter or add a new forest monitoring station."
        />
      ) : (
        <div className="overflow-x-auto rounded-card border border-fgborder bg-surface">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-fgborder bg-elevated/70 text-[11px] uppercase tracking-wider text-fgmuted">
              <tr>
                <th className="px-4 py-3">Site</th>
                <th className="px-4 py-3">District</th>
                <th className="px-4 py-3">Coordinates</th>
                <th className="px-4 py-3">Data Mode</th>
                <th className="px-4 py-3">Source</th>
                <th className="px-4 py-3">Risk</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-fgborder">
              {filtered.map((s) => (
                <tr key={s.id} className="hover:bg-white/[0.02]">
                  <td className="px-4 py-3 font-medium text-fgtext">
                    <div className="flex items-center gap-2">
                      <span>{s.name}</span>
                      {simSiteIds.has(s.id) && <SimulatedBadge />}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-fgmuted">{s.district}</td>
                  <td className="px-4 py-3 font-mono-num text-fgmuted">
                    {s.lat.toFixed(4)}, {s.lon.toFixed(4)}
                  </td>
                  <td className="px-4 py-3">
                    <select
                      value={s.data_mode}
                      onChange={(e) => handleModeChange(s, e.target.value as DataMode)}
                      className="rounded-ctrl border border-fgborder bg-elevated px-2 py-1 text-[11px] font-mono-num text-fgtext"
                    >
                      <option value="hybrid">hybrid</option>
                      <option value="sensor">sensor</option>
                      <option value="satellite">satellite</option>
                    </select>
                  </td>
                  <td className="px-4 py-3">
                    <SourceBadge source={s.current_source} />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-num font-bold text-fgtext">{s.current_risk_score}</span>
                      <RiskBadge level={s.current_risk_level} />
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right space-x-1">
                    <button
                      type="button"
                      onClick={() => openEdit(s)}
                      aria-label={`Edit ${s.name}`}
                      className="rounded-ctrl p-1.5 text-fgmuted hover:bg-elevated hover:text-fgtext"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(s)}
                      aria-label={`Delete ${s.name}`}
                      className="rounded-ctrl p-1.5 text-fgmuted hover:bg-red-500/15 hover:text-red-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Add Site Modal with Map Picker */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-2xl rounded-card border border-fgborder bg-surface p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-fgtext">
                {editingId ? "Edit Forest Monitoring Site" : "Add Forest Monitoring Site"}
              </h2>
              <button type="button" onClick={() => setModalOpen(false)} className="text-fgmuted hover:text-fgtext">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-3">
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Site Name (e.g. Rapti Buffer Zone)"
                  className="w-full rounded-ctrl border border-fgborder bg-elevated px-3 py-2 text-xs text-fgtext"
                />
                <input
                  required
                  value={form.district}
                  onChange={(e) => setForm({ ...form, district: e.target.value })}
                  placeholder="District"
                  className="w-full rounded-ctrl border border-fgborder bg-elevated px-3 py-2 text-xs text-fgtext"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    step="0.0001"
                    value={form.lat}
                    onChange={(e) => setForm({ ...form, lat: Number(e.target.value) })}
                    className="rounded-ctrl border border-fgborder bg-elevated px-3 py-2 text-xs font-mono-num text-fgtext"
                  />
                  <input
                    type="number"
                    step="0.0001"
                    value={form.lon}
                    onChange={(e) => setForm({ ...form, lon: Number(e.target.value) })}
                    className="rounded-ctrl border border-fgborder bg-elevated px-3 py-2 text-xs font-mono-num text-fgtext"
                  />
                </div>
                <select
                  value={form.data_mode}
                  onChange={(e) => setForm({ ...form, data_mode: e.target.value as DataMode })}
                  className="w-full rounded-ctrl border border-fgborder bg-elevated px-3 py-2 text-xs text-fgtext"
                >
                  <option value="hybrid">hybrid (sensor + 5m online fallback)</option>
                  <option value="satellite">satellite (online only)</option>
                  <option value="sensor">sensor (device only)</option>
                </select>
                <button
                  type="submit"
                  className="w-full rounded-ctrl bg-accent py-2 text-xs font-semibold text-white hover:bg-accent-hover"
                >
                  Save Site
                </button>
              </div>
              <div className="h-56 overflow-hidden rounded-card border border-fgborder">
                <NepalFireMap
                  sites={sites}
                  authorities={[]}
                  hotspots={[]}
                  onMapClick={(lat, lon) => setForm((f) => ({ ...f, lat, lon }))}
                />
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
