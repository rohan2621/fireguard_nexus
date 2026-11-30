import React from "react";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { RiskLevel, SourceType } from "@/api/types";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const RISK_COLORS: Record<RiskLevel, string> = {
  LOW: "#16A34A",
  MODERATE: "#CA8A04",
  HIGH: "#EA580C",
  VERY_HIGH: "#DC2626",
  EXTREME: "#B91C1C",
};

export function RiskBadge({ level, className }: { level: RiskLevel; className?: string }) {
  const color = RISK_COLORS[level] ?? "#16A34A";
  const isExtreme = level === "EXTREME";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-[3px] px-2 py-0.5 text-[11px] font-semibold tracking-wide uppercase font-mono-num",
        isExtreme && "pulse-extreme",
        className
      )}
      style={{
        backgroundColor: `${color}18`,
        color,
        border: `1px solid ${color}40`,
      }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
      {level.replace("_", " ")}
    </span>
  );
}

export function SourceBadge({ source }: { source: SourceType }) {
  const styles: Record<SourceType, string> = {
    sensor: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
    online: "bg-sky-500/12 text-sky-700 dark:text-sky-400 border-sky-500/30",
    stale: "bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/35",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-[3px] border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider font-mono-num",
        styles[source] ?? styles.online
      )}
    >
      {source}
    </span>
  );
}

export function SimulatedBadge({ label = "SIMULATED" }: { label?: string }) {
  return (
    <span className="inline-flex items-center rounded-[3px] border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300 font-mono-num">
      {label}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-xl bg-black/[0.06] dark:bg-white/10", className)} />;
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
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-fgborder bg-surface px-8 py-14 text-center">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-accent/10 text-accent">
        <Icon className="h-5 w-5" />
      </div>
      <p className="text-sm font-semibold text-fgtext">{title}</p>
      <p className="mt-1 max-w-sm text-xs text-fgmuted">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
