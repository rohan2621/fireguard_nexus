import React from "react";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { RiskLevel, SourceType } from "@/api/types";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const RISK_COLORS: Record<RiskLevel, string> = {
  LOW: "#22C55E",
  MODERATE: "#EAB308",
  HIGH: "#F97316",
  VERY_HIGH: "#EF4444",
  EXTREME: "#DC2626",
};

export function RiskBadge({ level, className }: { level: RiskLevel; className?: string }) {
  const color = RISK_COLORS[level] ?? "#22C55E";
  const isExtreme = level === "EXTREME";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-wide uppercase font-mono-num",
        isExtreme && "pulse-extreme",
        className
      )}
      style={{
        backgroundColor: `${color}22`,
        color,
        border: `1px solid ${color}55`,
      }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
      {level.replace("_", " ")}
    </span>
  );
}

export function SourceBadge({ source }: { source: SourceType }) {
  const palette: Record<SourceType, { bg: string; fg: string; border: string }> = {
    sensor: { bg: "rgba(34,197,94,0.14)", fg: "#4ADE80", border: "rgba(34,197,94,0.35)" },
    online: { bg: "rgba(56,189,248,0.14)", fg: "#38BDF8", border: "rgba(56,189,248,0.35)" },
    stale: { bg: "rgba(234,179,8,0.14)", fg: "#FACC15", border: "rgba(234,179,8,0.35)" },
  };
  const c = palette[source] ?? palette.online;
  return (
    <span
      className="inline-flex items-center rounded-[6px] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider font-mono-num"
      style={{ backgroundColor: c.bg, color: c.fg, border: `1px solid ${c.border}` }}
    >
      {source}
    </span>
  );
}

export function SimulatedBadge({ label = "SIMULATED" }: { label?: string }) {
  return (
    <span className="inline-flex items-center rounded-[6px] border border-amber-400/35 bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-300 font-mono-num">
      {label}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-ctrl bg-white/10", className)} />;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-card border border-dashed border-fgborder bg-surface/60 px-6 py-12 text-center">
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-accent/15 text-accent">
        <Icon className="h-5 w-5" />
      </div>
      <p className="text-sm font-semibold text-fgtext">{title}</p>
      <p className="mt-1 max-w-sm text-xs text-fgmuted">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
