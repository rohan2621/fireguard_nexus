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
  PhoneCall,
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
  const callBarOpen = useAppStore((s) => s.callBarOpen);
  const toggleCallBar = useAppStore((s) => s.toggleCallBar);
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
    connected: {
      label: t("topbar.live"),
      dot: "bg-emerald-500",
      pill: "text-emerald-700 dark:text-emerald-400 border-emerald-500/30 bg-emerald-500/10",
    },
    mock: {
      label: t("topbar.mockLive"),
      dot: "bg-amber-500",
      pill: "text-amber-700 dark:text-amber-300 border-amber-500/30 bg-amber-500/10",
    },
    reconnecting: {
      label: t("topbar.reconnecting"),
      dot: "bg-orange-500",
      pill: "text-orange-700 dark:text-orange-400 border-orange-500/30 bg-orange-500/10",
    },
    offline: {
      label: t("topbar.offline"),
      dot: "bg-red-500",
      pill: "text-red-700 dark:text-red-400 border-red-500/30 bg-red-500/10",
    },
  }[wsState];

  return (
    <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-fgborder bg-surface/90 px-4 sm:px-6 backdrop-blur-xl z-30">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileNav}
          aria-label="Open menu"
          className="focus-ring rounded-xl p-2 text-fgmuted hover:bg-elevated hover:text-fgtext md:hidden"
        >
          <Menu className="h-4 w-4" />
        </button>
        <div className="flex items-center gap-2 md:hidden">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-white">
            <Flame className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold text-fgtext">FireGuard</span>
        </div>

        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className="focus-ring hidden sm:flex items-center gap-3 rounded-xl border border-fgborder bg-elevated/80 px-3.5 py-2 text-xs text-fgmuted hover:border-black/20 dark:hover:border-white/20 hover:text-fgtext transition-all duration-200 w-72 lg:w-96"
        >
          <Search className="h-3.5 w-3.5 shrink-0" />
          <span className="flex-1 truncate text-left">{t("topbar.searchPlaceholder")}</span>
          <kbd className="inline-flex items-center gap-0.5 rounded-md border border-fgborder bg-surface px-1.5 py-0.5 text-[10px] font-mono-num">
            <Command className="h-2.5 w-2.5" />K
          </kbd>
        </button>
      </div>

      <div className="flex items-center gap-2.5">
        <div className={cn("inline-flex items-center gap-2 rounded-[3px] border px-3 py-1 text-[11px] font-semibold font-mono-num", statusMeta.pill)}>
          <span className={cn("h-2 w-2 rounded-[2px] animate-pulse", statusMeta.dot)} />
          <span>{statusMeta.label}</span>
        </div>

        <button
          type="button"
          onClick={toggleLanguage}
          className="focus-ring rounded-xl border border-fgborder bg-surface px-3 py-1.5 text-xs font-semibold font-mono-num text-fgtext hover:bg-elevated transition-all duration-200"
          title="Switch English / नेपाली"
        >
          {language === "en" ? "EN / ने" : "ने / EN"}
        </button>

        <button
          type="button"
          onClick={toggleCallBar}
          aria-label="Toggle Call Bar"
          className={cn(
            "focus-ring hidden lg:inline-flex items-center gap-1.5 rounded-[3px] border px-2.5 py-1.5 text-xs font-semibold transition-all duration-200",
            callBarOpen
              ? "bg-accent/12 text-accent border-accent/40"
              : "bg-surface text-fgmuted border-fgborder hover:text-fgtext hover:bg-elevated"
          )}
        >
          <PhoneCall className="h-3.5 w-3.5" />
          <span>Call Bar</span>
        </button>

        <button
          type="button"
          onClick={() => setSoundEnabled(!soundEnabled)}
          aria-label="Toggle alert sound"
          title="Toggle alert chime & voice"
          className={cn(
            "focus-ring hidden sm:inline-flex rounded-xl border border-fgborder p-2 transition-all duration-200",
            soundEnabled ? "bg-accent/12 text-accent border-accent/40" : "bg-surface text-fgmuted hover:text-fgtext hover:bg-elevated"
          )}
        >
          {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
        </button>

        <button
          type="button"
          onClick={toggleFullscreen}
          aria-label="Toggle fullscreen"
          title="Projector fullscreen"
          className="focus-ring hidden lg:inline-flex rounded-xl border border-fgborder bg-surface p-2 text-fgmuted hover:text-fgtext hover:bg-elevated transition-all duration-200"
        >
          <Maximize2 className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          aria-label="Toggle theme"
          className="focus-ring rounded-xl border border-fgborder bg-surface p-2 text-fgmuted hover:text-fgtext hover:bg-elevated transition-all duration-200"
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
            className="focus-ring inline-flex items-center gap-2 rounded-xl border border-fgborder bg-surface px-3 py-1.5 text-xs font-medium text-fgtext hover:bg-elevated"
            title={t("topbar.logout")}
          >
            <span className="hidden sm:inline font-mono-num">{user.username}</span>
            <LogOut className="h-3.5 w-3.5 text-fgmuted" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => navigate("/login")}
            className="focus-ring rounded-xl bg-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover"
          >
            {t("topbar.login")}
          </button>
        )}
      </div>
    </header>
  );
}
