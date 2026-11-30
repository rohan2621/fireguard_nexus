import React, { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Command,
  Flame,
  LogOut,
  Maximize2,
  Menu,
  Moon,
  Search,
  Sun,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useAppStore } from "@/store/useAppStore";
import { cn } from "@/components/ui/Primitives";

export function TopBar({ onOpenMobileNav }: { onOpenMobileNav?: () => void }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const theme = useAppStore((s) => s.theme);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const language = useAppStore((s) => s.language);
  const setLanguage = useAppStore((s) => s.setLanguage);
  const wsState = useAppStore((s) => s.wsState);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const soundEnabled = useAppStore((s) => s.soundEnabled);
  const setSoundEnabled = useAppStore((s) => s.setSoundEnabled);
  const user = useAppStore((s) => s.user);
  const setUser = useAppStore((s) => s.setUser);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setCommandPaletteOpen]);

  const toggleLanguage = () => {
    const next = language === "en" ? "ne" : "en";
    setLanguage(next);
    i18n.changeLanguage(next);
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  const statusMeta = {
    connected: { label: t("topbar.live"), dot: "bg-risk-low", pill: "text-emerald-400 border-emerald-500/30 bg-emerald-500/10" },
    mock: { label: t("topbar.mockLive"), dot: "bg-amber-400", pill: "text-amber-300 border-amber-400/30 bg-amber-400/10" },
    reconnecting: { label: t("topbar.reconnecting"), dot: "bg-risk-high", pill: "text-orange-400 border-orange-500/30 bg-orange-500/10" },
    offline: { label: t("topbar.offline"), dot: "bg-risk-veryhigh", pill: "text-red-400 border-red-500/30 bg-red-500/10" },
  }[wsState];

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-fgborder bg-surface/90 px-3 sm:px-4 backdrop-blur-md z-30">
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={onOpenMobileNav}
          aria-label="Open menu"
          className="focus-ring rounded-ctrl p-2 text-fgmuted hover:bg-elevated hover:text-fgtext md:hidden"
        >
          <Menu className="h-4 w-4" />
        </button>
        <div className="flex items-center gap-2 md:hidden">
          <div className="flex h-7 w-7 items-center justify-center rounded-ctrl bg-accent text-white">
            <Flame className="h-3.5 w-3.5" />
          </div>
          <span className="text-sm font-bold text-fgtext">FireGuard</span>
        </div>

        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className="focus-ring hidden sm:flex items-center gap-2.5 rounded-ctrl border border-fgborder bg-elevated/70 px-3 py-1.5 text-xs text-fgmuted hover:border-white/20 hover:text-fgtext transition-all duration-200 w-64 lg:w-80"
        >
          <Search className="h-3.5 w-3.5 shrink-0" />
          <span className="flex-1 truncate text-left">{t("topbar.searchPlaceholder")}</span>
          <kbd className="inline-flex items-center gap-0.5 rounded border border-fgborder bg-surface px-1.5 py-0.5 text-[10px] font-mono-num">
            <Command className="h-2.5 w-2.5" />K
          </kbd>
        </button>
      </div>

      <div className="flex items-center gap-2">
        <div className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold font-mono-num", statusMeta.pill)}>
          <span className={cn("h-2 w-2 rounded-full animate-pulse", statusMeta.dot)} />
          <span>{statusMeta.label}</span>
        </div>

        <button
          type="button"
          onClick={toggleLanguage}
          className="focus-ring rounded-ctrl border border-fgborder bg-elevated px-2.5 py-1.5 text-xs font-semibold font-mono-num text-fgtext hover:border-accent/50 transition-all duration-200"
          title="Switch English / नेपाली"
        >
          {language === "en" ? "EN / ने" : "ने / EN"}
        </button>

        <button
          type="button"
          onClick={() => setSoundEnabled(!soundEnabled)}
          aria-label="Toggle alert sound"
          title="Toggle alert chime & voice"
          className={cn(
            "focus-ring hidden sm:inline-flex rounded-ctrl border border-fgborder p-1.5 transition-all duration-200",
            soundEnabled ? "bg-accent/15 text-accent border-accent/40" : "bg-elevated text-fgmuted hover:text-fgtext"
          )}
        >
          {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
        </button>

        <button
          type="button"
          onClick={toggleFullscreen}
          aria-label="Toggle fullscreen"
          title="Projector fullscreen"
          className="focus-ring hidden lg:inline-flex rounded-ctrl border border-fgborder bg-elevated p-1.5 text-fgmuted hover:text-fgtext transition-all duration-200"
        >
          <Maximize2 className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          aria-label="Toggle theme"
          className="focus-ring rounded-ctrl border border-fgborder bg-elevated p-1.5 text-fgmuted hover:text-fgtext transition-all duration-200"
        >
          {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>

        {user ? (
          <button
            type="button"
            onClick={() => {
              localStorage.removeItem("fg_token");
              setUser(null);
              navigate("/login");
            }}
            className="focus-ring inline-flex items-center gap-1.5 rounded-ctrl border border-fgborder bg-elevated px-2.5 py-1.5 text-xs font-medium text-fgtext hover:border-white/20"
            title={t("topbar.logout")}
          >
            <span className="hidden sm:inline font-mono-num">{user.username}</span>
            <LogOut className="h-3.5 w-3.5 text-fgmuted" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => navigate("/login")}
            className="focus-ring rounded-ctrl bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover"
          >
            {t("topbar.login")}
          </button>
        )}
      </div>
    </header>
  );
}
