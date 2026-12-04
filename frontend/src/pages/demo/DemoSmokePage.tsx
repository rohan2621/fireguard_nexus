import React, { useEffect, useState } from "react";
import { Activity, ArrowRight, Flame } from "lucide-react";
import { apiClient } from "@/api/client";
import type { ExhibitionReadings } from "@/api/types";
import { useAppStore } from "@/store/useAppStore";

interface Props {
  readings?: ExhibitionReadings;
  autoFlowEnabled?: boolean;
  guidedActive?: boolean;
  onAdvanceToFinalRisk?: (reason: string) => void;
  onRefreshAll: () => void;
}

export function DemoSmokePage({
  readings,
  autoFlowEnabled = false,
  guidedActive = false,
  onAdvanceToFinalRisk,
  onRefreshAll,
}: Props) {
  const addToast = useAppStore((s) => s.addToast);
  const smoke = readings?.smoke_detector;
  const hasReading = Boolean(smoke?.has_reading && smoke.smoke_raw !== null);

  useEffect(() => {
    if (!guidedActive || !autoFlowEnabled || !onAdvanceToFinalRisk) return;
    const t = window.setTimeout(() => {
      const label =
        smoke?.smoke_raw != null ? `Smoke ADC=${smoke.smoke_raw}` : "Smoke sensor checked";
      onAdvanceToFinalRisk(`${label} — calculating Final Risk, Spread Impact & Authority Alert...`);
    }, 2000);
    return () => window.clearTimeout(t);
  }, [guidedActive, autoFlowEnabled, onAdvanceToFinalRisk, smoke?.smoke_raw]);

  const [inputSmoke, setInputSmoke] = useState("");
  const [busyPush, setBusyPush] = useState(false);

  const pushRealSmoke = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = Number(inputSmoke);
    if (!Number.isFinite(val) || val < 0 || val > 1023) {
      addToast({ title: "Enter an integer MQ-2 ADC value between 0 and 1023", level: "HIGH" });
      return;
    }
    setBusyPush(true);
    try {
      await apiClient.postTelemetry({
        device_id: "arduino-uno-exhibition",
        temperature_c: readings?.thermometer.temperature_c ?? 25.0,
        humidity_pct: readings?.thermometer.humidity_pct ?? 50.0,
        wind_speed_ms: readings?.thermometer.wind_speed_ms ?? 2.0,
        smoke_raw: Math.round(val),
      });
      onRefreshAll();
      addToast({
        title: "Smoke detector reading recorded",
        description: `MQ-2 ADC: ${Math.round(val)} / 1023`,
        level: val >= 300 ? "HIGH" : "INFO",
      });
    } finally {
      setBusyPush(false);
    }
  };

  const smokeVal = smoke?.smoke_raw;
  const barPct = smokeVal !== null && smokeVal !== undefined ? Math.min(100, Math.max(0, (smokeVal / 1023) * 100)) : 0;

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <div className="lg:col-span-7 rounded-[4px] border border-fgborder bg-surface p-5 space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Flame className="h-4 w-4 text-accent" />
            <h2 className="text-sm font-bold uppercase tracking-wider text-fgtext">
              Smoke &amp; Gas Detector (MQ-2 Analog)
            </h2>
          </div>
          <span
            className={`rounded-[3px] border px-2.5 py-0.5 text-[10px] font-bold font-mono-num ${
              !hasReading
                ? "border-fgborder bg-elevated text-fgmuted"
                : smokeVal! >= 400
                  ? "border-red-500/40 bg-red-500/10 text-red-600"
                  : smokeVal! >= 300
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-600"
                    : "border-emerald-500/40 bg-emerald-500/10 text-emerald-600"
            }`}
          >
            {!hasReading
              ? "NO REAL DATA"
              : smokeVal! >= 400
                ? "HEAVY SMOKE"
                : smokeVal! >= 300
                  ? "SMOKE DETECTED"
                  : "CLEAN AIR"}
          </span>
        </div>

        <div className="rounded-[4px] border border-fgborder bg-elevated/60 p-4 flex items-baseline justify-between">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-fgmuted">Analog Sensor Reading (ADC)</div>
            <div className="mt-1 text-4xl font-bold font-mono-num text-fgtext">
              {smokeVal !== null && smokeVal !== undefined ? smokeVal : "--"}{" "}
              <span className="text-sm font-normal text-fgmuted">/ 1023</span>
            </div>
          </div>
          <div className="text-right text-xs font-mono-num text-fgmuted">
            <div>Alert Threshold: ≥ 300</div>
            <div>{hasReading ? `${barPct.toFixed(1)}% ADC` : "No sensor connected"}</div>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex justify-between text-xs text-fgmuted font-mono-num">
            <span>MQ-2 Gas Concentration</span>
            <span>{!hasReading ? "UNCONNECTED" : smokeVal! >= 300 ? "POSITIVE" : "NEGATIVE"}</span>
          </div>
          <div className="h-3 w-full rounded-[2px] bg-elevated overflow-hidden border border-fgborder">
            <div
              className={`h-full transition-all duration-300 ${
                !hasReading
                  ? "bg-transparent"
                  : smokeVal! >= 400
                    ? "bg-red-500"
                    : smokeVal! >= 300
                      ? "bg-amber-500"
                      : "bg-emerald-500"
              }`}
              style={{ width: `${barPct}%` }}
            />
          </div>
        </div>

        <div className="rounded-[4px] border border-fgborder bg-elevated/40 p-3 text-xs font-mono-num text-fgmuted flex flex-wrap items-center justify-between gap-2">
          <span>Device: {smoke?.device_id ?? "None connected"}</span>
          <span>{smoke?.ts ? `Recorded: ${new Date(smoke.ts).toLocaleTimeString()}` : "No smoke reading posted yet"}</span>
        </div>

        {onAdvanceToFinalRisk && (
          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] font-mono-num text-fgmuted">
              {guidedActive && autoFlowEnabled ? "Auto-advancing to Final Risk & Impact..." : "Step 3 of 4"}
            </span>
            <button
              type="button"
              onClick={() => onAdvanceToFinalRisk("Calculating Final Risk & Spread Impact...")}
              className="inline-flex items-center gap-1.5 rounded-[3px] border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-400 hover:bg-emerald-500/20"
            >
              Next: Final Risk &amp; Impact
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      <div className="lg:col-span-5 rounded-[4px] border border-fgborder bg-surface p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-accent" />
          <h3 className="text-sm font-bold uppercase tracking-wider text-fgtext">
            Ingest Smoke Reading
          </h3>
        </div>
        <p className="text-xs text-fgmuted">
          If you have no hardware smoke detector attached, leave this empty — the Final Risk page will never use fake
          smoke numbers.
        </p>

        <form onSubmit={pushRealSmoke} className="space-y-3 text-xs">
          <div>
            <label className="block text-fgmuted mb-1">Measured MQ-2 ADC (0 – 1023)</label>
            <input
              type="number"
              min="0"
              max="1023"
              value={inputSmoke}
              onChange={(e) => setInputSmoke(e.target.value)}
              placeholder="e.g. 420"
              className="w-full rounded-[3px] border border-fgborder bg-elevated px-3 py-2 font-mono-num text-fgtext"
            />
          </div>
          <button
            type="submit"
            disabled={busyPush}
            className="w-full rounded-[3px] bg-accent px-4 py-2 font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
          >
            {busyPush ? "Posting..." : "Submit Smoke Reading"}
          </button>
        </form>
      </div>
    </div>
  );
}
