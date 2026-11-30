import React, { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Bell, CheckCircle2, Download, Phone, MessageSquare, Volume2 } from "lucide-react";
import { apiClient, API_BASE_URL } from "@/api/client";
import { EmptyState, RiskBadge, Skeleton } from "@/components/ui/Primitives";
import { useAppStore } from "@/store/useAppStore";

export function AlertsPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const addToast = useAppStore((s) => s.addToast);
  const [statusFilter, setStatusFilter] = useState("");
  const [siteFilter, setSiteFilter] = useState("");

  const { data: alerts = [], isLoading } = useQuery({
    queryKey: ["alerts", statusFilter, siteFilter],
    queryFn: () => apiClient.listAlerts(statusFilter || undefined, siteFilter || undefined),
    refetchInterval: 8000,
  });

  const siteIds = useMemo(() => Array.from(new Set(alerts.map((a) => a.site_id))), [alerts]);

  const handleAck = async (id: number) => {
    await apiClient.ackAlert(id, "admin");
    await qc.invalidateQueries({ queryKey: ["alerts"] });
    await qc.invalidateQueries({ queryKey: ["stats"] });
    addToast({ title: `Alert #${id} acknowledged`, level: "INFO" });
  };

  const exportCsv = () => {
    const header = "id,site_id,risk_level,risk_score,channel,recipient,status,created_at\n";
    const rows = alerts
      .map(
        (a) =>
          `${a.id},"${a.site_id}",${a.risk_level},${a.risk_score},${a.channel},"${a.recipient}",${a.status},${a.created_at}`
      )
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "fireguard-alerts.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  const statusChip: Record<string, string> = {
    dry_run: "border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300",
    sent: "border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
    failed: "border-red-500/35 bg-red-500/12 text-red-700 dark:text-red-300",
    acked: "border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300",
  };

  return (
    <div className="mx-auto max-w-6xl p-6 sm:p-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-fgtext">Alerts Timeline</h1>
          <p className="text-xs text-fgmuted">
            Bilingual (EN + NE) emergency dispatches with cooldown & hysteresis protection.
          </p>
        </div>
        <button
          type="button"
          onClick={exportCsv}
          className="focus-ring inline-flex items-center gap-2 rounded-ctrl border border-fgborder bg-surface px-3.5 py-2 text-xs font-semibold text-fgtext hover:border-accent/50"
        >
          <Download className="h-3.5 w-3.5" />
          Export CSV
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3 rounded-card border border-fgborder bg-surface p-3">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-ctrl border border-fgborder bg-elevated px-3 py-1.5 text-xs text-fgtext"
        >
          <option value="">All Statuses</option>
          <option value="dry_run">dry_run</option>
          <option value="sent">sent</option>
          <option value="failed">failed</option>
          <option value="acked">acked</option>
        </select>

        <select
          value={siteFilter}
          onChange={(e) => setSiteFilter(e.target.value)}
          className="rounded-ctrl border border-fgborder bg-elevated px-3 py-1.5 text-xs text-fgtext"
        >
          <option value="">All Sites</option>
          {siteIds.map((sid) => (
            <option key={sid} value={sid}>
              {sid}
            </option>
          ))}
        </select>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      ) : alerts.length === 0 ? (
        <EmptyState
          icon={Bell}
          title="No alerts recorded"
          description="Trigger a Fire Detected scenario on the Simulation page to test end-to-end alerting."
        />
      ) : (
        <div className="space-y-3">
          {alerts.map((a) => (
            <div
              key={a.id}
              className="rounded-card border border-fgborder bg-surface p-4 transition-colors hover:border-white/20"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <RiskBadge level={a.risk_level} />
                    <span className="inline-flex items-center gap-1 rounded-[6px] border border-fgborder bg-elevated px-2 py-0.5 text-[11px] font-mono-num uppercase text-fgtext">
                      {a.channel === "call" ? <Phone className="h-3 w-3" /> : <MessageSquare className="h-3 w-3" />}
                      {a.channel}
                    </span>
                    <span
                      className={`rounded-[3px] border px-2.5 py-0.5 text-[10px] font-bold uppercase font-mono-num ${
                        statusChip[a.status] ?? statusChip.dry_run
                      }`}
                    >
                      {a.status}
                    </span>
                    {a.status === "dry_run" && (
                      <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                        {t("labels.dryRunNotice")}
                      </span>
                    )}
                  </div>

                  <div className="text-sm font-semibold text-fgtext">
                    {a.recipient} <span className="text-fgmuted font-mono-num text-xs">({a.site_id})</span>
                  </div>

                  {typeof a.payload?.message_en === "string" && (
                    <p className="text-xs text-fgmuted">{a.payload.message_en}</p>
                  )}
                  {typeof a.payload?.message_ne === "string" && (
                    <p className="text-xs text-fgmuted">{a.payload.message_ne}</p>
                  )}

                  {a.channel === "call" && typeof a.payload?.audio_url === "string" && (
                    <div className="pt-1 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          new Audio(`${API_BASE_URL}${String(a.payload.audio_url)}`).play().catch(() => {});
                        }}
                        className="inline-flex items-center gap-1.5 rounded-[3px] border border-accent/40 bg-accent/10 px-2.5 py-1 text-[11px] font-semibold text-accent hover:bg-accent/20"
                      >
                        <Volume2 className="h-3.5 w-3.5" />
                        Play Kokoro Voice Call
                      </button>
                      {typeof a.payload?.voice_model === "string" && (
                        <span className="text-[10px] font-mono-num text-fgmuted">
                          Voice: {a.payload.voice_model}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-col items-end gap-2">
                  <span className="text-[11px] font-mono-num text-fgmuted">
                    {new Date(a.created_at).toLocaleString()}
                  </span>
                  {a.status !== "acked" ? (
                    <button
                      type="button"
                      onClick={() => handleAck(a.id)}
                      className="focus-ring inline-flex items-center gap-1.5 rounded-ctrl bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Acknowledge
                    </button>
                  ) : (
                    <span className="text-[11px] font-mono-num text-sky-400">
                      Acked by {a.acked_by ?? "admin"}
                    </span>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
