import React, { useEffect, useRef, useState } from "react";
import { Bot, Mic, MicOff, Send, Volume2 } from "lucide-react";
import { apiClient, API_BASE_URL } from "@/api/client";
import type { ExhibitionReadings } from "@/api/types";
import { useAppStore } from "@/store/useAppStore";

interface VoiceModelsMeta {
  ready: boolean;
  engine: string;
  default_voice: string;
  voices: Array<{ id: string; name: string; lang: string }>;
}

interface Props {
  siteId: string;
  readings?: ExhibitionReadings;
  voiceModels?: VoiceModelsMeta;
  targetPhone: string;
  onRefreshAll: () => void;
}

export function DemoVoiceAgentPage({ siteId, readings, voiceModels, targetPhone, onRefreshAll }: Props) {
  const addToast = useAppStore((s) => s.addToast);
  const [voiceId, setVoiceId] = useState("af_sarah");
  const [voiceSpeed, setVoiceSpeed] = useState(1.02);
  const [agentQuery, setAgentQuery] = useState("");
  const [agentReply, setAgentReply] = useState<string | null>(null);
  const [busyAgent, setBusyAgent] = useState(false);
  const [listeningMic, setListeningMic] = useState(false);
  const [autoAnnounceFire, setAutoAnnounceFire] = useState(true);
  const lastAnnouncedTs = useRef<string | null>(null);

  const playAgentSpeech = (text: string, audioUrl?: string | null) => {
    if (audioUrl) {
      new Audio(`${API_BASE_URL}${audioUrl}`).play().catch(() => {
        if ("speechSynthesis" in window) {
          window.speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(text);
          u.rate = voiceSpeed;
          window.speechSynthesis.speak(u);
        }
      });
      return;
    }
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = voiceSpeed;
      window.speechSynthesis.speak(u);
    }
  };

  const askVoiceAgent = async (promptText: string) => {
    const q = promptText.trim();
    if (!q) return;
    setBusyAgent(true);
    try {
      const res = await apiClient.askDemoVoiceAgent({
        query: q,
        site_id: siteId,
        voice_id: voiceId,
        speed: voiceSpeed,
        usb_call_number: targetPhone.trim() || undefined,
      });
      setAgentReply(res.reply_text);
      playAgentSpeech(res.reply_text, res.audio_url);
      if (res.call_result) {
        onRefreshAll();
        addToast({
          title: res.call_result.status === "sent" ? "Voice Agent Initiated Call" : "Voice Agent Call Failed",
          description: res.call_result.detail,
          level: res.call_result.status === "sent" ? "EXTREME" : "HIGH",
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Voice agent failed";
      setAgentReply(msg);
      addToast({ title: "Voice Agent Error", description: msg, level: "HIGH" });
    } finally {
      setBusyAgent(false);
    }
  };

  const startVoiceMic = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
    };
    const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Rec) {
      addToast({ title: "Speech recognition unavailable in this browser — type a command below", level: "INFO" });
      return;
    }
    const rec = new Rec();
    rec.lang = "en-US";
    rec.interimResults = false;
    setListeningMic(true);
    rec.onresult = (ev) => {
      const spoken = ev.results?.[0]?.[0]?.transcript?.trim();
      if (spoken) {
        setAgentQuery(spoken);
        askVoiceAgent(spoken);
      }
    };
    rec.onerror = () => setListeningMic(false);
    rec.onend = () => setListeningMic(false);
    rec.start();
  };

  useEffect(() => {
    if (!autoAnnounceFire || !readings?.camera.confirmed) return;
    const key = readings.camera.ts ?? String(readings.camera.confidence);
    if (lastAnnouncedTs.current === key) return;
    lastAnnouncedTs.current = key;
    const pct = readings.camera.confidence !== null ? Math.round(readings.camera.confidence * 100) : 0;
    const msg = `FireGuard Voice Alert! Real fire confirmed at ${readings.site_name} with ${pct} percent camera confidence.`;
    setAgentReply(msg);
    apiClient
      .speakDemoVoiceBlob(msg, voiceId, voiceSpeed)
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        const a = new Audio(url);
        a.onended = () => URL.revokeObjectURL(url);
        a.play().catch(() => playAgentSpeech(msg));
      })
      .catch(() => playAgentSpeech(msg));
  }, [
    autoAnnounceFire,
    readings?.camera.confirmed,
    readings?.camera.ts,
    readings?.camera.confidence,
    readings?.site_name,
    voiceId,
    voiceSpeed,
  ]);

  return (
    <div className="rounded-[4px] border border-fgborder bg-surface p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-[4px] bg-accent/15 text-accent">
            <Bot className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold uppercase tracking-wider text-fgtext">
              FireGuard Voice Agent (Demo Mode Only)
            </h2>
            <p className="text-xs text-fgmuted">
              Speak or type commands — reads real sensor data aloud via Kokoro-82M and can trigger USB SIM calls.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-[3px] border border-fgborder bg-elevated px-2.5 py-1 text-[10px] font-mono-num text-fgmuted">
            {voiceModels?.ready ? "Kokoro-82M Neural Voice" : "Browser Speech Synthesis"}
          </span>
          <select
            value={voiceId}
            onChange={(e) => setVoiceId(e.target.value)}
            className="rounded-[3px] border border-fgborder bg-elevated px-2.5 py-1 text-xs text-fgtext"
          >
            {(voiceModels?.voices ?? [{ id: "af_sarah", name: "Sarah (US Female)", lang: "en-us" }]).map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} [{v.id}]
              </option>
            ))}
          </select>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-fgmuted font-mono-num">
            <span>{voiceSpeed.toFixed(2)}x</span>
            <input
              type="range"
              min={0.75}
              max={1.35}
              step={0.05}
              value={voiceSpeed}
              onChange={(e) => setVoiceSpeed(Number(e.target.value))}
              className="w-20 accent-[#FF5A1F]"
            />
          </label>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={startVoiceMic}
          className={`inline-flex items-center gap-1.5 rounded-[3px] px-3.5 py-2 text-xs font-semibold text-white ${
            listeningMic ? "bg-red-600 animate-pulse" : "bg-sky-600 hover:bg-sky-700"
          }`}
        >
          {listeningMic ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          {listeningMic ? "Listening..." : "Speak to Agent"}
        </button>

        <input
          type="text"
          value={agentQuery}
          onChange={(e) => setAgentQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") askVoiceAgent(agentQuery);
          }}
          placeholder='Ask e.g. "status report", "emergency briefing", or "call +97798..."'
          className="flex-1 min-w-[240px] rounded-[3px] border border-fgborder bg-elevated px-3 py-2 text-xs text-fgtext"
        />

        <button
          type="button"
          disabled={busyAgent || !agentQuery.trim()}
          onClick={() => askVoiceAgent(agentQuery)}
          className="inline-flex items-center gap-1.5 rounded-[3px] bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
          {busyAgent ? "Speaking..." : "Ask Agent"}
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="flex flex-wrap gap-2">
          {[
            { label: "Live Status Report", q: "status report" },
            { label: "Emergency Briefing", q: "emergency briefing" },
            { label: "Camera AI Check", q: "camera fire status" },
            { label: "USB Phone Check", q: "usb phone status" },
            { label: "Speak & Dial Authority", q: "call emergency contact" },
          ].map((chip) => (
            <button
              key={chip.label}
              type="button"
              disabled={busyAgent}
              onClick={() => {
                setAgentQuery(chip.q);
                askVoiceAgent(chip.q);
              }}
              className="inline-flex items-center gap-1.5 rounded-[3px] border border-fgborder bg-elevated px-3 py-1.5 text-xs font-medium text-fgtext hover:border-accent/50 disabled:opacity-50"
            >
              <Volume2 className="h-3.5 w-3.5 text-accent" />
              {chip.label}
            </button>
          ))}
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-fgtext cursor-pointer select-none">
          <input
            type="checkbox"
            checked={autoAnnounceFire}
            onChange={(e) => setAutoAnnounceFire(e.target.checked)}
            className="rounded border-fgborder accent-[#FF5A1F]"
          />
          <span>Auto-announce confirmed fire aloud</span>
        </label>
      </div>

      {agentReply && (
        <div className="rounded-[4px] border border-fgborder bg-elevated/60 px-4 py-3 text-xs text-fgtext flex items-start justify-between gap-3">
          <span className="leading-relaxed">{agentReply}</span>
          <button
            type="button"
            onClick={() => playAgentSpeech(agentReply)}
            className="shrink-0 font-semibold text-accent hover:underline"
          >
            Replay Audio
          </button>
        </div>
      )}
    </div>
  );
}
