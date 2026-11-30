import React, { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PhoneCall, Play, ShieldCheck, Volume2, X } from "lucide-react";
import { apiClient, API_BASE_URL } from "@/api/client";
import type { Authority, Site } from "@/api/types";
import { useAppStore } from "@/store/useAppStore";

export function CallBar({
  authorities,
  sites,
}: {
  authorities: Authority[];
  sites: Site[];
}) {
  const qc = useQueryClient();
  const callBarOpen = useAppStore((s) => s.callBarOpen);
  const toggleCallBar = useAppStore((s) => s.toggleCallBar);
  const selectedSiteId = useAppStore((s) => s.selectedSiteId);
  const selectedVoiceId = useAppStore((s) => s.selectedVoiceId);
  const setSelectedVoiceId = useAppStore((s) => s.setSelectedVoiceId);
  const addToast = useAppStore((s) => s.addToast);

  const [selectedAuthId, setSelectedAuthId] = useState<string>("custom");
  const [toNumber, setToNumber] = useState("+977-9800000001");
  const [recipientName, setRecipientName] = useState("Division Forest Office Chitwan");
  const [speed, setSpeed] = useState(1.0);
  const [script, setScript] = useState(
    "Emergency FireGuard alert! Confirmed extreme forest fire at Chitwan National Park Kasara. Satellite, camera, dry humidity, temperature, and wind all confirm active fire. Immediate response requested."
  );
  const [busyPreview, setBusyPreview] = useState(false);
  const [busyCall, setBusyCall] = useState(false);
  const [playLocalSpeaker, setPlayLocalSpeaker] = useState(true);
  const [lastCallStatus, setLastCallStatus] = useState<{
    status: string;
    provider?: string;
    detail?: string;
    recipient?: string;
  } | null>(null);

  const { data: voiceMeta } = useQuery({
    queryKey: ["kokoro-voices"],
    queryFn: () => apiClient.getVoiceModels(),
    staleTime: 60000,
  });

  useEffect(() => {
    if (authorities.length > 0 && selectedAuthId === "custom" && toNumber === "+977-9800000001") {
      setSelectedAuthId(String(authorities[0].id));
      setToNumber(authorities[0].phone);
      setRecipientName(authorities[0].name);
    }
  }, [authorities]);

  if (!callBarOpen) return null;

  const activeSite = sites.find((s) => s.id === selectedSiteId) ?? sites[0];

  const handleAuthorityPick = (val: string) => {
    setSelectedAuthId(val);
    if (val === "custom") return;
    const found = authorities.find((a) => String(a.id) === val);
    if (found) {
      setToNumber(found.phone);
      setRecipientName(found.name);
    }
  };

  const playWebSpeechFallback = (text: string) => {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = speed;
      window.speechSynthesis.speak(u);
    }
  };

  const handlePreviewVoice = async () => {
    setBusyPreview(true);
    try {
      if (apiClient.isMockMode() || !voiceMeta?.ready) {
        playWebSpeechFallback(script);
        return;
      }
      const blob = await apiClient.previewVoiceBlob(script, selectedVoiceId, speed);
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play();
    } catch {
      playWebSpeechFallback(script);
    } finally {
      setBusyPreview(false);
    }
  };

  const handlePlaceCall = async () => {
    setBusyCall(true);
    try {
      const res = await apiClient.placeCall({
        to_number: toNumber.trim(),
        recipient_name: recipientName.trim() || "Duty Officer",
        site_id: activeSite?.id,
        script: script.trim(),
        voice_id: selectedVoiceId,
        speed,
      });
      await qc.invalidateQueries({ queryKey: ["alerts"] });
      await qc.invalidateQueries({ queryKey: ["stats"] });

      setLastCallStatus({
        status: res.status,
        provider: res.provider,
        detail: res.detail,
        recipient: res.recipient,
      });

      if (playLocalSpeaker) {
        if (res.audio_url) {
          new Audio(`${API_BASE_URL}${res.audio_url}`).play().catch(() => playWebSpeechFallback(script));
        } else {
          playWebSpeechFallback(script);
        }
      }

      addToast({
        title:
          res.status === "sent"
            ? `GSM Call Triggered (${res.provider ?? "inoutbot"})`
            : res.status === "failed"
              ? `GSM Call Failed (${res.provider ?? "inoutbot"})`
              : `Call Logged (${res.status})`,
        description: res.detail || `${res.recipient} • Voice: ${res.voice_id}`,
        level: res.status === "failed" ? "VERY_HIGH" : "EXTREME",
        siteId: res.site_id,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to reach backend call API";
      setLastCallStatus({ status: "failed", provider: "api", detail: msg });
      addToast({
        title: "Voice Call Request Error",
        description: msg,
        level: "VERY_HIGH",
      });
    } finally {
      setBusyCall(false);
    }
  };

  return (
    <aside className="hidden lg:flex flex-col w-[316px] shrink-0 border-l border-fgborder bg-surface/95 backdrop-blur-xl z-30 overflow-hidden">
      {/* Header */}
      <div className="flex h-16 items-center justify-between border-b border-fgborder px-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-[4px] bg-accent text-white">
            <PhoneCall className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold text-fgtext">Emergency Call Bar</div>
            <div className="text-[10px] font-mono-num text-fgmuted">
              {voiceMeta?.ready ? "Kokoro-82M Ready" : "Voice Ready"} •{" "}
              {voiceMeta?.notify_provider?.toUpperCase() ?? "LOG"}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={toggleCallBar}
          aria-label="Close Call Bar"
          className="rounded-[3px] p-1.5 text-fgmuted hover:bg-elevated hover:text-fgtext"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Recipient / Number */}
        <div className="space-y-2 rounded-[4px] border border-fgborder bg-elevated/50 p-3.5">
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-fgmuted">
            1. Which Number to Call
          </label>
          <select
            value={selectedAuthId}
            onChange={(e) => handleAuthorityPick(e.target.value)}
            className="w-full rounded-[3px] border border-fgborder bg-surface px-2.5 py-2 text-xs text-fgtext"
          >
            <option value="custom">Custom Phone Number</option>
            {authorities.map((a) => (
              <option key={a.id} value={String(a.id)}>
                {a.name} ({a.district})
              </option>
            ))}
          </select>

          <input
            value={recipientName}
            onChange={(e) => {
              setSelectedAuthId("custom");
              setRecipientName(e.target.value);
            }}
            placeholder="Officer / Station Name"
            className="w-full rounded-[3px] border border-fgborder bg-surface px-2.5 py-2 text-xs text-fgtext"
          />

          <input
            value={toNumber}
            onChange={(e) => {
              setSelectedAuthId("custom");
              setToNumber(e.target.value);
            }}
            placeholder="+977XXXXXXXXXX"
            className="w-full rounded-[3px] border border-fgborder bg-surface px-2.5 py-2 text-xs font-mono-num text-fgtext"
          />
        </div>

        {/* Voice Model Picker (All Manhwa Kokoro Voices) */}
        <div className="space-y-2.5 rounded-[4px] border border-fgborder bg-elevated/50 p-3.5">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-fgmuted">
              2. Voice Model (Manhwa Kokoro)
            </label>
            <span className="rounded-[3px] border border-fgborder bg-surface px-1.5 py-0.5 text-[10px] font-mono-num text-fgmuted">
              {voiceMeta?.voices?.length ?? 11} voices
            </span>
          </div>

          <select
            value={selectedVoiceId}
            onChange={(e) => setSelectedVoiceId(e.target.value)}
            className="w-full rounded-[3px] border border-fgborder bg-surface px-2.5 py-2 text-xs text-fgtext"
          >
            {(voiceMeta?.voices ?? []).map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} [{v.id}]
              </option>
            ))}
          </select>

          <div className="text-[11px] text-fgmuted">
            <div className="flex justify-between font-mono-num mb-1">
              <span>Speaking Speed</span>
              <span className="text-fgtext font-semibold">{speed.toFixed(2)}x</span>
            </div>
            <input
              type="range"
              min={0.75}
              max={1.35}
              step={0.05}
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
              className="w-full accent-[#FF5A1F]"
            />
          </div>
        </div>

        {/* What to Say */}
        <div className="space-y-2 rounded-[4px] border border-fgborder bg-elevated/50 p-3.5">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-fgmuted">
              3. What to Say
            </label>
            {activeSite && (
              <button
                type="button"
                onClick={() =>
                  setScript(
                    `Emergency FireGuard alert! Confirmed EXTREME forest fire at ${activeSite.name} in ${activeSite.district}. Satellite, camera, dry humidity, temperature, and wind all confirm fire danger. Risk score is ${activeSite.current_risk_score} out of 100.`
                  )
                }
                className="text-[10px] font-semibold text-accent hover:underline"
              >
                Use {activeSite.district} Site
              </button>
            )}
          </div>

          <textarea
            rows={5}
            value={script}
            onChange={(e) => setScript(e.target.value)}
            placeholder="Type the emergency voice message to speak..."
            className="w-full rounded-[3px] border border-fgborder bg-surface p-2.5 text-xs leading-relaxed text-fgtext outline-none focus:border-accent"
          />

          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() =>
                setScript(
                  "Attention forest ranger! Extreme wildfire detected with high wind and low humidity. Please dispatch response team immediately."
                )
              }
              className="rounded-[3px] border border-fgborder bg-surface px-2 py-1 text-[10px] font-medium text-fgmuted hover:text-fgtext"
            >
              Extreme Dispatch
            </button>
            <button
              type="button"
              onClick={() =>
                setScript(
                  "FireGuard Nexus exhibition system check. Satellite vision and ground Arduino IoT sensors are online and operational."
                )
              }
              className="rounded-[3px] border border-fgborder bg-surface px-2 py-1 text-[10px] font-medium text-fgmuted hover:text-fgtext"
            >
              Exhibition Test
            </button>
          </div>
        </div>

        {/* Auto-Call Consensus Note */}
        <div className="rounded-[4px] border border-emerald-500/30 bg-emerald-500/10 p-3 text-[11px] text-emerald-800 dark:text-emerald-300 flex items-start gap-2">
          <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <b>Auto-Call Rule:</b> Automatic calls fire only when <b>EXTREME</b> + Satellite/Vision + Dry Humidity + Temp + Wind all say YES.
          </div>
        </div>

        {/* Last GSM Call Result */}
        {lastCallStatus && (
          <div
            className={`rounded-[4px] border p-3 text-[11px] space-y-1 ${
              lastCallStatus.status === "sent"
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200"
                : lastCallStatus.status === "failed"
                  ? "border-red-500/40 bg-red-500/10 text-red-800 dark:text-red-200"
                  : "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200"
            }`}
          >
            <div className="flex items-center justify-between font-semibold uppercase tracking-wider text-[10px]">
              <span>GSM Status: {lastCallStatus.status}</span>
              <span className="font-mono-num">{lastCallStatus.provider ?? "inoutbot"}</span>
            </div>
            {lastCallStatus.detail && (
              <div className="font-mono-num text-[10px] leading-snug break-words">{lastCallStatus.detail}</div>
            )}
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <div className="border-t border-fgborder p-4 space-y-2.5 bg-surface">
        <label className="flex items-center gap-2 text-[11px] text-fgmuted cursor-pointer select-none">
          <input
            type="checkbox"
            checked={playLocalSpeaker}
            onChange={(e) => setPlayLocalSpeaker(e.target.checked)}
            className="rounded-[2px] accent-[#FF5A1F]"
          />
          Play Kokoro voice on PC speaker when calling
        </label>

        <button
          type="button"
          disabled={busyPreview || !script.trim()}
          onClick={handlePreviewVoice}
          className="w-full inline-flex items-center justify-center gap-2 rounded-[3px] border border-fgborder bg-elevated py-2 text-xs font-semibold text-fgtext hover:border-accent/50"
        >
          <Volume2 className="h-3.5 w-3.5 text-accent" />
          {busyPreview ? "Synthesizing Voice..." : "Preview Voice (Test Audio)"}
        </button>

        <button
          type="button"
          disabled={busyCall || !script.trim() || !toNumber.trim()}
          onClick={handlePlaceCall}
          className="w-full inline-flex items-center justify-center gap-2 rounded-[3px] bg-accent py-2.5 text-xs font-semibold text-white hover:bg-accent-hover shadow-accentGlow"
        >
          <Play className="h-3.5 w-3.5" />
          {busyCall ? "Calling..." : "Place Call Now"}
        </button>
      </div>
    </aside>
  );
}
