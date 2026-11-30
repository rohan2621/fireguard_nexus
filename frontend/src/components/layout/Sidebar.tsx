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
  Settings,
  ShieldAlert,
  Smartphone,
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
    { to: "/authorities", label: t("nav.authorities"), icon: ShieldAlert },
    { to: "/settings", label: t("nav.settings"), icon: Settings },
    { to: "/phone", label: t("nav.phoneNode"), icon: Smartphone },
  ];

  return (
    <aside
      className={cn(
        "hidden md:flex flex-col border-r border-fgborder bg-surface/95 backdrop-blur-md transition-all duration-200 z-30",
        collapsed ? "w-[68px]" : "w-[228px]"
      )}
    >
      <div className="flex h-14 items-center justify-between border-b border-fgborder px-3.5">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-ctrl bg-accent text-white shadow-accentGlow">
            <Flame className="h-4 w-4" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <div className="truncate text-sm font-bold tracking-tight text-fgtext">FireGuard</div>
              <div className="truncate text-[10px] font-medium uppercase tracking-wider text-fgmuted">
                Nexus Nepal
              </div>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label="Toggle sidebar"
          className="focus-ring rounded-ctrl p-1.5 text-fgmuted hover:bg-elevated hover:text-fgtext transition-colors duration-200"
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>

      <nav className="flex-1 space-y-1 p-2.5 overflow-y-auto" aria-label="Main Navigation">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  "focus-ring group flex items-center gap-3 rounded-ctrl px-3 py-2 text-[13px] font-medium transition-all duration-200",
                  isActive
                    ? "bg-accent/15 text-accent border border-accent/30 shadow-accentGlow"
                    : "text-fgmuted hover:bg-elevated hover:text-fgtext border border-transparent"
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
        <div className="border-t border-fgborder p-3 text-[11px] text-fgmuted">
          <div className="flex items-center justify-between">
            <span>Model Engine</span>
            <span className="font-mono-num text-fgtext">rules-v1</span>
          </div>
          <div className="mt-1 flex items-center justify-between">
            <span>Telemetry</span>
            <span className="font-mono-num text-emerald-400">30 Sites</span>
          </div>
        </div>
      )}
    </aside>
  );
}
