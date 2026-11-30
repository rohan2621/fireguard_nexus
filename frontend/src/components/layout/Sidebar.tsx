import React from "react";
import { NavLink } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Bell,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Flame,
  FlaskConical,
  Map as MapIcon,
  MapPin,
  Presentation,
  Settings,
  ShieldAlert,
  Smartphone,
  Video,
} from "lucide-react";
import { useAppStore } from "@/store/useAppStore";
import { cn } from "@/components/ui/Primitives";

export function Sidebar() {
  const { t } = useTranslation();
  const collapsed = useAppStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);

  const items = [
    { to: "/", label: t("nav.commandCenter"), icon: MapIcon, end: true },
    { to: "/sites", label: t("nav.sites"), icon: MapPin },
    { to: "/alerts", label: t("nav.alerts"), icon: Bell },
    { to: "/devices", label: t("nav.devices"), icon: Cpu },
    { to: "/simulation", label: t("nav.simulation"), icon: FlaskConical },
    { to: "/streams", label: t("nav.streams"), icon: Video },
    { to: "/authorities", label: t("nav.authorities"), icon: ShieldAlert },
    { to: "/settings", label: t("nav.settings"), icon: Settings },
    { to: "/phone", label: t("nav.phoneNode"), icon: Smartphone },
    { to: "/demo", label: t("nav.demo"), icon: Presentation },
  ];

  return (
    <aside
      className={cn(
        "hidden md:flex flex-col border-r border-fgborder bg-surface/95 backdrop-blur-xl transition-all duration-200 z-30",
        collapsed ? "w-[76px]" : "w-[244px]"
      )}
    >
      <div className="flex h-16 items-center justify-between border-b border-fgborder px-4">
        <div className="flex items-center gap-3 overflow-hidden">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent text-white shadow-accentGlow">
            <Flame className="h-4.5 w-4.5" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <div className="truncate text-[15px] font-semibold tracking-tight text-fgtext">FireGuard</div>
              <div className="truncate text-[11px] font-medium text-fgmuted">
                Nepal Early Warning
              </div>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label="Toggle sidebar"
          className="focus-ring rounded-lg p-1.5 text-fgmuted hover:bg-elevated hover:text-fgtext transition-colors duration-200"
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>

      <nav className="flex-1 space-y-1.5 p-3.5 overflow-y-auto" aria-label="Main Navigation">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  "focus-ring group flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-[13px] font-medium transition-all duration-200",
                  isActive
                    ? "bg-accent/10 text-accent font-semibold"
                    : "text-fgmuted hover:bg-elevated hover:text-fgtext"
                )
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              {!collapsed && <span className="truncate">{item.label}</span>}
            </NavLink>
          );
        })}
      </nav>

      {!collapsed && (
        <div className="m-3.5 rounded-xl border border-fgborder bg-elevated/70 p-3.5 text-[11px] text-fgmuted space-y-1.5">
          <div className="flex items-center justify-between">
            <span>Risk Engine</span>
            <span className="font-mono-num font-semibold text-fgtext">rules-v1</span>
          </div>
          <div className="flex items-center justify-between">
            <span>Coverage</span>
            <span className="font-mono-num font-semibold text-emerald-600 dark:text-emerald-400">30 Sites</span>
          </div>
        </div>
      )}
    </aside>
  );
}
