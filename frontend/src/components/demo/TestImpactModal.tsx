import React, { useEffect, useRef, useState } from "react";
import {
  Banknote,
  CheckCircle2,
  Flame,
  MessageSquare,
  ShieldAlert,
  Truck,
  Volume2,
  X,
} from "lucide-react";
import { apiClient } from "@/api/client";
import type { DemoTestSimResult } from "@/api/types";
import { RiskBadge } from "@/components/ui/Primitives";
import { useAppStore } from "@/store/useAppStore";

export function playAlertChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const tones = [880, 660, 880, 1046];
    tones.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = freq;
      const t0 = ctx.currentTime + idx * 0.14;
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.exponentialRampToValueAtTime(0.18, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.12);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.13);
    });
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 900);
  } catch {
    // ignore Web Audio block
  }
}

interface TestImpactModalProps {
  open: boolean;
  simResult: DemoTestSimResult | null;
  imageUrl: string | null;
  allowSmsOption: boolean;
  soundTriggerKey: number;
  onClose: () => void;
}

export function TestImpactModal({
  open,
  simResult,
  imageUrl,
  allowSmsOption,
  soundTriggerKey,
  onClose,
}: TestImpactModalProps) {
  const addToast = useAppStore((s) => s.addToast);
  const [speakingSound, setSpeakingSound] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  const stopAudio = React.useCallback(() => {
    audioRef.current?.pause();
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingSound(false);
  }, []);

  const playSound = React.useCallback(async (summaryText: string) => {
    playAlertChime();
    setSpeakingSound(true);
    audioRef.current?.pause();
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }

    window.setTimeout(async () => {
      try {
        const blob = await apiClient.speakDemoVoice(summaryText);
        const url = URL.createObjectURL(blob);
        audioUrlRef.current = url;
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.onended = () => setSpeakingSound(false);
        await audio.play();
      } catch {
        try {
          if ("speechSynthesis" in window) {
            window.speechSynthesis.cancel();
            const utter = new SpeechSynthesisUtterance(summaryText);
            utter.rate = 1.03;
            utter.onend = () => setSpeakingSound(false);
            window.speechSynthesis.speak(utter);
          } else {
            setSpeakingSound(false);
          }
        } catch {
          setSpeakingSound(false);
        }
      }
    }, 350);
  }, []);

  useEffect(() => {
    if (open && simResult && soundTriggerKey > 0) {
      void playSound(simResult.voice_summary);
    }
    return () => {
      if (!open) stopAudio();
    };
  }, [open, simResult, soundTriggerKey, playSound, stopAudio]);

  useEffect(() => {
    return () => {
      stopAudio();
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    };
  }, [stopAudio]);

  if (!open || !simResult) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-2xl rounded-[6px] border-2 border-red-500/70 bg-surface shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 bg-red-600/20 border-b border-red-500/40 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="h-5 w-5 text-red-400 animate-pulse" />
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold uppercase tracking-wider text-fgtext">
                  Fire Brigade &amp; Cost Alert (Test)
                </span>
                <RiskBadge level={simResult.risk.level} />
              </div>
              <div className="text-xs text-fgmuted">
                {simResult.site.name} ({simResult.site.district}) • Risk {simResult.risk.score}/100
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void playSound(simResult.voice_summary)}
              className="inline-flex items-center gap-1.5 rounded-[3px] border border-fgborder bg-elevated px-2.5 py-1.5 text-xs font-semibold text-fgtext hover:border-accent"
            >
              <Volume2 className={`h-3.5 w-3.5 ${speakingSound ? "text-emerald-400 animate-pulse" : ""}`} />
              {speakingSound ? "Playing..." : "Replay Sound"}
            </button>
            <button
              type="button"
              onClick={() => {
                stopAudio();
                onClose();
              }}
              className="rounded-[3px] border border-fgborder bg-elevated p-1.5 text-fgmuted hover:text-fgtext"
              aria-label="Close popup"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {imageUrl && (
            <div className="rounded-[4px] border border-red-500/40 bg-black overflow-hidden">
              <img
                src={imageUrl}
                alt="Detected fire frame"
                className="max-h-56 w-full object-contain mx-auto"
              />
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-[4px] border border-red-500/40 bg-red-500/10 p-3.5 space-y-1">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-red-300">
                <Truck className="h-3.5 w-3.5" />
                Fire Brigades Needed
              </div>
              <div className="text-2xl font-bold font-mono-num text-fgtext">
                {simResult.impact.brigade_dispatch?.fire_brigades_needed ?? 1}{" "}
                <span className="text-xs font-normal text-fgmuted">Units</span>
              </div>
              <div className="text-[11px] font-mono-num text-fgmuted">
                {simResult.impact.brigade_dispatch?.firefighters_needed ?? 6} Firefighters •{" "}
                {simResult.impact.brigade_dispatch?.water_tankers_needed ?? 1} Water Tanker(s)
              </div>
            </div>

            <div className="rounded-[4px] border border-amber-500/40 bg-amber-500/10 p-3.5 space-y-1">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-amber-300">
                <Banknote className="h-3.5 w-3.5" />
                Estimated Cost (60m)
              </div>
              <div className="text-2xl font-bold font-mono-num text-fgtext">
                {simResult.impact.economic_impact.horizon_60m.formatted_npr}
              </div>
              <div className="text-[11px] font-mono-num text-fgmuted">
                ≈ ${simResult.impact.economic_impact.horizon_60m.total_usd.toLocaleString()} USD • 120m:{" "}
                {simResult.impact.economic_impact.horizon_120m.formatted_npr}
              </div>
            </div>

            <div className="rounded-[4px] border border-fgborder bg-elevated/60 p-3.5 space-y-1">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-fgmuted">
                <Flame className="h-3.5 w-3.5 text-orange-400" />
                Spread Coverage
              </div>
              <div className="text-2xl font-bold font-mono-num text-fgtext">
                {simResult.impact.horizons["60"]?.area_hectares ?? 0}{" "}
                <span className="text-xs font-normal text-fgmuted">ha (60m)</span>
              </div>
              <div className="text-[11px] font-mono-num text-fgmuted">
                120m: {simResult.impact.horizons["120"]?.area_hectares ?? 0} ha • Rate:{" "}
                {simResult.impact.head_ros_kmh} km/h
              </div>
            </div>
          </div>

          <div className="rounded-[4px] border border-fgborder bg-elevated/40 p-3 text-xs space-y-1">
            <div className="font-semibold text-fgtext">{simResult.voice_summary}</div>
            <div className="text-[11px] font-mono-num text-fgmuted">
              Nearest Station/Authority: {simResult.nearest_authority?.name ?? "N/A"} (
              {simResult.nearest_authority?.phone ?? "--"} •{" "}
              {simResult.nearest_authority?.distance_km ?? "--"} km)
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-fgborder">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono-num text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Dry-Run Complete — No SMS Sent
            </span>
            <div className="flex items-center gap-2">
              {allowSmsOption && (
                <button
                  type="button"
                  onClick={() => {
                    void apiClient
                      .notifyNearestAuthority({
                        site_id: simResult.site.id,
                        custom_phone: simResult.nearest_authority?.phone,
                        open_usb_sms: true,
                      })
                      .then((r) => {
                        addToast({
                          title: `SMS Sent to ${r.nearest_authority.name}`,
                          description: r.nearest_authority.phone,
                          level: "HIGH",
                        });
                      });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-[3px] bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  Send Optional SMS
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  stopAudio();
                  onClose();
                }}
                className="rounded-[3px] bg-accent px-4 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover"
              >
                Close Popup
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
