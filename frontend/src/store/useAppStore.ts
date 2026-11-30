import { create } from "zustand";
import type { WsConnectionState } from "@/api/wsClient";
import type { RiskLevel, SpreadSimulationResult, WsEvent } from "@/api/types";

export interface ToastNotice {
  id: string;
  title: string;
  description?: string;
  level: RiskLevel | "INFO";
  siteId?: string;
}

export interface MapLayersState {
  satellite: boolean;
  heatmap: boolean;
  hotspots: boolean;
  authorities: boolean;
  wind: boolean;
  spread: boolean;
}

interface AppState {
  theme: "dark" | "light";
  language: "en" | "ne";
  sidebarCollapsed: boolean;
  callBarOpen: boolean;
  selectedVoiceId: string;
  selectedSiteId: string | null;
  commandPaletteOpen: boolean;
  wsState: WsConnectionState;
  backendUnreachable: boolean;
  soundEnabled: boolean;
  extremePulseActive: boolean;
  activeSpread: SpreadSimulationResult | null;
  layers: MapLayersState;
  tickerEvents: WsEvent[];
  toasts: ToastNotice[];
  user: { username: string; role: string } | null;

  setTheme: (theme: "dark" | "light") => void;
  toggleTheme: () => void;
  setLanguage: (lang: "en" | "ne") => void;
  toggleSidebar: () => void;
  toggleCallBar: () => void;
  setSelectedVoiceId: (id: string) => void;
  setSelectedSiteId: (id: string | null) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setWsState: (state: WsConnectionState) => void;
  setBackendUnreachable: (v: boolean) => void;
  setSoundEnabled: (v: boolean) => void;
  triggerExtremePulse: () => void;
  setActiveSpread: (spread: SpreadSimulationResult | null) => void;
  toggleLayer: (key: keyof MapLayersState) => void;
  setLayer: (key: keyof MapLayersState, val: boolean) => void;
  pushTickerEvent: (ev: WsEvent) => void;
  addToast: (toast: Omit<ToastNotice, "id">) => void;
  dismissToast: (id: string) => void;
  setUser: (user: { username: string; role: string } | null) => void;
}

export const useAppStore = create<AppState>((set) => ({
  theme: "light",
  language: "en",
  sidebarCollapsed: false,
  callBarOpen: true,
  selectedVoiceId: "af_sarah",
  selectedSiteId: null,
  commandPaletteOpen: false,
  wsState: "mock",
  backendUnreachable: false,
  soundEnabled: false,
  extremePulseActive: false,
  activeSpread: null,
  layers: {
    satellite: false,
    heatmap: true,
    hotspots: true,
    authorities: true,
    wind: false,
    spread: true,
  },
  tickerEvents: [],
  toasts: [],
  user: { username: "admin", role: "admin" },

  setTheme: (theme) => {
    document.documentElement.classList.remove("dark", "light");
    document.documentElement.classList.add(theme);
    set({ theme });
  },
  toggleTheme: () =>
    set((s) => {
      const next = s.theme === "dark" ? "light" : "dark";
      document.documentElement.classList.remove("dark", "light");
      document.documentElement.classList.add(next);
      return { theme: next };
    }),
  setLanguage: (language) => set({ language }),
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  toggleCallBar: () => set((s) => ({ callBarOpen: !s.callBarOpen })),
  setSelectedVoiceId: (selectedVoiceId) => set({ selectedVoiceId }),
  setSelectedSiteId: (selectedSiteId) => set({ selectedSiteId }),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  setWsState: (wsState) => set({ wsState }),
  setBackendUnreachable: (backendUnreachable) => set({ backendUnreachable }),
  setSoundEnabled: (soundEnabled) => set({ soundEnabled }),
  triggerExtremePulse: () => {
    set({ extremePulseActive: true });
    window.setTimeout(() => set({ extremePulseActive: false }), 4500);
  },
  setActiveSpread: (activeSpread) => set({ activeSpread }),
  toggleLayer: (key) =>
    set((s) => ({ layers: { ...s.layers, [key]: !s.layers[key] } })),
  setLayer: (key, val) =>
    set((s) => ({ layers: { ...s.layers, [key]: val } })),
  pushTickerEvent: (ev) =>
    set((s) => ({ tickerEvents: [ev, ...s.tickerEvents].slice(0, 30) })),
  addToast: (toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [{ ...toast, id }, ...s.toasts].slice(0, 4) }));
    window.setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, 6000);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  setUser: (user) => set({ user }),
}));
