import React, { useState } from "react";
import { NavLink } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, X } from "lucide-react";
import { Sidebar } from "./Sidebar";
import { CallBar } from "./CallBar";
import { TopBar } from "./TopBar";
import { CommandPalette } from "./CommandPalette";
import { apiClient } from "@/api/client";
import type { Authority, Site } from "@/api/types";
import { useAppStore } from "@/store/useAppStore";
import { RiskBadge, cn } from "@/components/ui/Primitives";

export function AppShell({
  children,
  sites,
  authorities = [],
  onSwitchToDemo,
}: {
  children: React.ReactNode;
  sites: Site[];
  authorities?: Authority[];
  onSwitchToDemo: () => void;
}) {
  const { t } = useTranslation();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const extremePulseActive = useAppStore((s) => s.extremePulseActive);
  const backendUnreachable = useAppStore((s) => s.backendUnreachable);
  const setBackendUnreachable = useAppStore((s) => s.setBackendUnreachable);
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);
  const setSelectedSiteId = useAppStore((s) => s.setSelectedSiteId);

  const mobileLinks = [
    { to: "/", label: t("nav.commandCenter") },
    { to: "/sites", label: t("nav.sites") },
    { to: "/alerts", label: t("nav.alerts") },
    { to: "/devices", label: t("nav.devices") },
    { to: "/simulation", label: t("nav.simulation") },
    { to: "/streams", label: t("nav.streams") },
    { to: "/authorities", label: t("nav.authorities") },
    { to: "/settings", label: t("nav.settings") },
    { to: "/phone", label: t("nav.phoneNode") },
    { to: "/demo", label: t("nav.demo") },
  ];

  return (
    <div className="relative flex h-screen w-screen overflow-hidden bg-bg text-fgtext">
      <Sidebar />

      <div className="relative flex flex-1 flex-col min-w-0 overflow-hidden">
        <TopBar onOpenMobileNav={() => setMobileNavOpen(true)} />

        {backendUnreachable && !apiClient.isMockMode() && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/15 px-4 py-2 text-xs text-amber-200 z-30">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-400" />
              <span>{t("labels.backendUnreachable")}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                apiClient.setForceMock(true);
                setBackendUnreachable(false);
                onSwitchToDemo();
              }}
              className="rounded-ctrl bg-amber-500 px-3 py-1 font-semibold text-black hover:bg-amber-400 transition-colors"
            >
              {t("labels.switchToDemo")}
            </button>
          </div>
        )}

        <main className="relative flex-1 min-h-0 overflow-auto">{children}</main>
      </div>

      <CallBar authorities={authorities} sites={sites} />

      {/* Screen-edge pulse overlay on EXTREME alert */}
      {extremePulseActive && (
        <div className="pointer-events-none fixed inset-0 z-50 edge-alert-pulse border-2 border-risk-extreme/60" />
      )}

      {/* Floating Toasts */}
      <div className="pointer-events-none fixed right-4 top-16 z-50 flex w-80 max-w-[90vw] flex-col gap-2">
        <AnimatePresence>
          {toasts.map((toast) => (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, x: 40 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 40 }}
              className="pointer-events-auto glass-panel p-3.5 shadow-2xl"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    {toast.level !== "INFO" && <RiskBadge level={toast.level} />}
                    <span className="truncate text-xs font-semibold text-fgtext">{toast.title}</span>
                  </div>
                  {toast.description && (
                    <p className="mt-1 text-[11px] text-fgmuted">{toast.description}</p>
                  )}
                  {toast.siteId && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSiteId(toast.siteId!);
                        dismissToast(toast.id);
                      }}
                      className="mt-2 text-[11px] font-semibold text-accent hover:underline"
                    >
                      Focus on map →
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  className="text-fgmuted hover:text-fgtext"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {/* Mobile Drawer Navigation */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="fixed inset-0 bg-black/60" onClick={() => setMobileNavOpen(false)} />
          <div className="relative z-10 flex w-64 flex-col bg-surface border-r border-fgborder p-4">
            <div className="flex items-center justify-between pb-3 border-b border-fgborder">
              <span className="font-bold text-fgtext">FireGuard Nexus</span>
              <button type="button" onClick={() => setMobileNavOpen(false)} className="text-fgmuted">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 space-y-1">
              {mobileLinks.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === "/"}
                  onClick={() => setMobileNavOpen(false)}
                  className={({ isActive }) =>
                    cn(
                      "block rounded-ctrl px-3 py-2 text-sm font-medium",
                      isActive ? "bg-accent/15 text-accent" : "text-fgmuted hover:bg-elevated"
                    )
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </div>
          </div>
        </div>
      )}

      <CommandPalette sites={sites} />
    </div>
  );
}
