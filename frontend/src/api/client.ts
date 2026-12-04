import {
  INITIAL_MOCK_ALERTS,
  INITIAL_MOCK_AUTHORITIES,
  INITIAL_MOCK_DEVICES,
  INITIAL_MOCK_HOTSPOTS,
  INITIAL_MOCK_SITES,
  buildMockFactors,
  buildMockForecast,
  buildMockGrid,
  buildMockHistory,
  buildMockSpread,
  haversineKm,
  scoreToLevel,
} from "./mockData";
import { mockWsBus } from "./mockWebSocket";
import type {
  AlertItem,
  Authority,
  DemoScenarioResult,
  DetectResult,
  Device,
  ExhibitionReadings,
  GeoJsonFeatureCollection,
  Hotspot,
  LoginResponse,
  MonitoredStream,
  ScenarioType,
  Site,
  SiteCreateInput,
  SiteForecast,
  SiteRisk,
  SpreadSimulationResult,
  StatsSummary,
  TelemetryPayload,
  TelemetryReading,
} from "./types";

const ENV_MOCK = (import.meta.env.VITE_MOCK ?? "true").toString().toLowerCase() === "true";
export const API_BASE_URL = (import.meta.env.VITE_API_URL ?? "http://localhost:8000").toString().replace(/\/$/, "");
export const DEFAULT_DEVICE_KEY = (import.meta.env.VITE_DEVICE_KEY ?? "fireguard-device-key-2026").toString();

class ApiClient {
  private forceMock: boolean = ENV_MOCK;
  private onBackendErrorCb?: () => void;

  // Mutable in-memory mock state for interactive exhibition use
  private sites: Site[] = structuredClone(INITIAL_MOCK_SITES);
  private devices: Device[] = structuredClone(INITIAL_MOCK_DEVICES);
  private authorities: Authority[] = structuredClone(INITIAL_MOCK_AUTHORITIES);
  private alerts: AlertItem[] = structuredClone(INITIAL_MOCK_ALERTS);
  private hotspots: Hotspot[] = structuredClone(INITIAL_MOCK_HOTSPOTS);
  private streams: MonitoredStream[] = [];
  private detectCount = 0;

  isMockMode(): boolean {
    return this.forceMock;
  }

  setForceMock(val: boolean): void {
    this.forceMock = val;
  }

  getApiUrl(): string {
    return API_BASE_URL;
  }

  onBackendError(cb: () => void): void {
    this.onBackendErrorCb = cb;
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const token = localStorage.getItem("fg_token");
    const headers: Record<string, string> = {
      ...(init?.headers as Record<string, string> | undefined),
    };
    if (!(init?.body instanceof FormData) && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    if (token && !headers["Authorization"]) {
      headers["Authorization"] = `Bearer ${token}`;
    }

    try {
      const res = await fetch(`${API_BASE_URL}/api/v1${path}`, { ...init, headers });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `HTTP ${res.status}`);
      }
      if (res.status === 204) return undefined as T;
      return (await res.json()) as T;
    } catch (err) {
      if (err instanceof TypeError) {
        this.onBackendErrorCb?.();
      }
      throw err;
    }
  }

  async getHealth(): Promise<{ status: string; notify_provider?: string }> {
    if (this.forceMock) return { status: "ok", notify_provider: "log" };
    return this.request("/health");
  }

  async getStats(): Promise<StatsSummary> {
    if (this.forceMock) {
      const sites_by_level = { LOW: 0, MODERATE: 0, HIGH: 0, VERY_HIGH: 0, EXTREME: 0 };
      let sum = 0;
      for (const s of this.sites) {
        sites_by_level[s.current_risk_level] = (sites_by_level[s.current_risk_level] || 0) + 1;
        sum += s.current_risk_score;
      }
      return {
        sites_by_level,
        active_alerts: this.alerts.filter((a) => a.status !== "acked").length,
        devices_online: this.devices.filter((d) => d.online).length,
        avg_risk: Number((sum / Math.max(1, this.sites.length)).toFixed(1)),
      };
    }
    return this.request("/stats");
  }

  async listSites(): Promise<Site[]> {
    if (this.forceMock) return structuredClone(this.sites);
    return this.request("/sites");
  }

  async createSite(input: SiteCreateInput): Promise<Site> {
    if (this.forceMock) {
      const site: Site = {
        id: input.id || `site-${Date.now()}`,
        name: input.name,
        district: input.district,
        province: input.province || "Bagmati",
        lat: input.lat,
        lon: input.lon,
        elevation_m: input.elevation_m ?? 500,
        slope_deg: input.slope_deg ?? 15,
        data_mode: input.data_mode ?? "hybrid",
        current_risk_score: 28,
        current_risk_level: "MODERATE",
        current_source: "online",
        updated_at: new Date().toISOString(),
      };
      this.sites.unshift(site);
      return structuredClone(site);
    }
    return this.request("/sites", { method: "POST", body: JSON.stringify(input) });
  }

  async updateSite(id: string, patch: Partial<Site>): Promise<Site> {
    if (this.forceMock) {
      const s = this.sites.find((x) => x.id === id);
      if (!s) throw new Error("Site not found");
      Object.assign(s, patch, { updated_at: new Date().toISOString() });
      return structuredClone(s);
    }
    return this.request(`/sites/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
  }

  async deleteSite(id: string): Promise<void> {
    if (this.forceMock) {
      this.sites = this.sites.filter((x) => x.id !== id);
      return;
    }
    return this.request(`/sites/${id}`, { method: "DELETE" });
  }

  async getSiteRisk(id: string): Promise<SiteRisk> {
    if (this.forceMock) {
      const s = this.sites.find((x) => x.id === id) ?? this.sites[0];
      return {
        score: s.current_risk_score,
        level: s.current_risk_level,
        factors: buildMockFactors(s, s.current_risk_level === "EXTREME"),
        source: s.current_source,
        model: "rules-v1",
        updated_at: s.updated_at,
      };
    }
    return this.request(`/sites/${id}/risk`);
  }

  async getSiteHistory(id: string, hours = 24): Promise<TelemetryReading[]> {
    if (this.forceMock) {
      const s = this.sites.find((x) => x.id === id) ?? this.sites[0];
      return buildMockHistory(s, hours);
    }
    return this.request(`/sites/${id}/history?hours=${hours}`);
  }

  async getSiteForecast(id: string): Promise<SiteForecast> {
    if (this.forceMock) {
      const s = this.sites.find((x) => x.id === id) ?? this.sites[0];
      return buildMockForecast(s);
    }
    return this.request(`/sites/${id}/forecast`);
  }

  async getRiskGrid(bbox = "80.0,26.3,88.2,30.5"): Promise<GeoJsonFeatureCollection> {
    if (this.forceMock) {
      const [minLon, minLat, maxLon, maxLat] = bbox.split(",").map(Number);
      return buildMockGrid(minLon, minLat, maxLon, maxLat, this.sites);
    }
    return this.request(`/risk/grid?bbox=${encodeURIComponent(bbox)}`);
  }

  async getHotspots(bbox = "80.0,26.3,88.2,30.5"): Promise<{ count: number; note: string; hotspots: Hotspot[] }> {
    if (this.forceMock) {
      return {
        count: this.hotspots.length,
        note: "NASA FIRMS VIIRS/MODIS hotspots lag by hours; they confirm active fires rather than instant ignition.",
        hotspots: this.hotspots,
      };
    }
    return this.request(`/hotspots?bbox=${encodeURIComponent(bbox)}`);
  }

  async simulateSpread(body: {
    lat: number;
    lon: number;
    wind_speed_ms: number;
    wind_dir_deg: number;
    humidity_pct: number;
    slope_deg: number;
  }): Promise<SpreadSimulationResult> {
    if (this.forceMock) {
      return buildMockSpread(
        body.lat,
        body.lon,
        body.wind_speed_ms,
        body.wind_dir_deg,
        body.humidity_pct,
        body.slope_deg,
        this.sites,
        this.authorities
      );
    }
    return this.request("/simulate/spread", { method: "POST", body: JSON.stringify(body) });
  }

  async listAlerts(status?: string, siteId?: string): Promise<AlertItem[]> {
    if (this.forceMock) {
      return this.alerts.filter(
        (a) => (!status || a.status === status) && (!siteId || a.site_id === siteId)
      );
    }
    const q = new URLSearchParams();
    if (status) q.set("status", status);
    if (siteId) q.set("site_id", siteId);
    const qs = q.toString();
    return this.request(`/alerts${qs ? `?${qs}` : ""}`);
  }

  async ackAlert(id: number, ackedBy = "admin"): Promise<AlertItem> {
    if (this.forceMock) {
      const a = this.alerts.find((x) => x.id === id);
      if (!a) throw new Error("Alert not found");
      a.status = "acked";
      a.acked_by = ackedBy;
      a.acked_at = new Date().toISOString();
      return structuredClone(a);
    }
    return this.request(`/alerts/${id}/ack`, {
      method: "POST",
      body: JSON.stringify({ acked_by: ackedBy }),
    });
  }

  async listAuthorities(): Promise<Authority[]> {
    if (this.forceMock) return structuredClone(this.authorities);
    return this.request("/authorities");
  }

  async createAuthority(input: Omit<Authority, "id">): Promise<Authority> {
    if (this.forceMock) {
      const row: Authority = { ...input, id: this.authorities.length + 1 };
      this.authorities.push(row);
      return structuredClone(row);
    }
    return this.request("/authorities", { method: "POST", body: JSON.stringify(input) });
  }

  async listDevices(): Promise<Device[]> {
    if (this.forceMock) return structuredClone(this.devices);
    return this.request("/devices");
  }

  async createDevice(input: { id: string; site_id: string; name: string; simulated: boolean }): Promise<Device> {
    if (this.forceMock) {
      const s = this.sites.find((x) => x.id === input.site_id);
      const dev: Device = {
        id: input.id,
        site_id: input.site_id,
        name: input.name,
        simulated: input.simulated,
        online: false,
        lat: s?.lat ?? 27.7,
        lon: s?.lon ?? 85.3,
        battery_pct: 100,
        last_seen_at: null,
      };
      this.devices.unshift(dev);
      return structuredClone(dev);
    }
    return this.request("/devices", { method: "POST", body: JSON.stringify(input) });
  }

  async postTelemetry(payload: TelemetryPayload, deviceKey = DEFAULT_DEVICE_KEY): Promise<Record<string, unknown>> {
    if (this.forceMock) {
      const dev = this.devices.find((d) => d.id === payload.device_id);
      const siteId = dev?.site_id ?? "site-chitwan-kasara";
      if (dev) {
        dev.online = true;
        dev.last_seen_at = new Date().toISOString();
        dev.last_readings = {
          temperature_c: payload.temperature_c,
          humidity_pct: payload.humidity_pct,
          wind_speed_ms: payload.wind_speed_ms,
        };
      }
      const s = this.sites.find((x) => x.id === siteId);
      if (s) {
        const newScore = Number(
          Math.min(
            100,
            Math.max(
              8,
              (payload.temperature_c - 15) * 1.1 + (80 - payload.humidity_pct) * 0.4 + payload.wind_speed_ms * 1.2 + 8
            )
          ).toFixed(1)
        );
        s.current_risk_score = newScore;
        s.current_risk_level = scoreToLevel(newScore);
        s.current_source = "sensor";
        s.updated_at = new Date().toISOString();
        mockWsBus.emit({
          type: "telemetry",
          site_id: s.id,
          ts: s.updated_at,
          data: { ...payload, simulated: dev?.simulated ?? true, source: "sensor" },
        });
        mockWsBus.emit({
          type: "risk_update",
          site_id: s.id,
          ts: s.updated_at,
          data: { score: s.current_risk_score, level: s.current_risk_level, source: "sensor", model: "rules-v1" },
        });
      }
      return { status: "ok", simulated: true, site_id: siteId };
    }
    return this.request("/telemetry", {
      method: "POST",
      headers: { "X-Device-Key": deviceKey },
      body: JSON.stringify(payload),
    });
  }

  async detectFire(file: Blob, siteId?: string, cameraId = "web-upload"): Promise<DetectResult> {
    if (this.forceMock) {
      this.detectCount += 1;
      const confirmed = this.detectCount % 2 === 0;
      const res: DetectResult = {
        detection_id: this.detectCount,
        site_id: siteId ?? "site-chitwan-kasara",
        camera_id: cameraId,
        mock: true,
        is_real_model: false,
        is_real_fire: true,
        prediction: confirmed ? "REAL_FIRE" : "SUSPECTED_FIRE",
        provider: "mock_flame_cv",
        confirmed,
        consecutive_hits: confirmed ? 2 : 1,
        confidence: 0.87,
        boxes: [{ label: "fire_mock", confidence: 0.87, x1: 95, y1: 72, x2: 310, y2: 265 }],
        annotated_image_path: null,
        alerts_triggered: confirmed ? 2 : 0,
      };
      if (siteId) {
        mockWsBus.emit({
          type: "detection",
          site_id: siteId,
          ts: new Date().toISOString(),
          data: { confidence: 0.87, confirmed, mock: true },
        });
      }
      return res;
    }
    const fd = new FormData();
    fd.append("file", file, "frame.jpg");
    if (siteId) fd.append("site_id", siteId);
    fd.append("camera_id", cameraId);
    return this.request("/detect", { method: "POST", body: fd });
  }

  async triggerDemoScenario(siteId: string, scenario: ScenarioType): Promise<DemoScenarioResult> {
    if (this.forceMock) {
      const s = this.sites.find((x) => x.id === siteId) ?? this.sites[0];
      const ts = new Date().toISOString();
      let score = 21;
      if (scenario === "dry_wind") score = 74;
      if (scenario === "fire_detected") score = 92;
      if (scenario === "normal" || scenario === "reset") score = 22;

      s.current_risk_score = score;
      s.current_risk_level = scoreToLevel(score);
      s.current_source = "sensor";
      s.updated_at = ts;

      mockWsBus.emit({
        type: "risk_update",
        site_id: s.id,
        ts,
        data: { score, level: s.current_risk_level, source: "sensor", model: "rules-v1", simulated: true },
      });

      const alertsCreated: Array<{ id: number; channel: string; recipient: string; status: string }> = [];
      if (scenario === "fire_detected" || scenario === "dry_wind") {
        const nearest = [...this.authorities]
          .map((a) => ({ a, dist: haversineKm(s.lat, s.lon, a.lat, a.lon) }))
          .sort((x, y) => x.dist - y.dist)
          .slice(0, 2);

        for (const { a, dist } of nearest) {
          for (const channel of ["sms", "call"] as const) {
            const newId = (this.alerts[0]?.id ?? 0) + this.alerts.length + 1;
            const item: AlertItem = {
              id: newId,
              site_id: s.id,
              authority_id: a.id,
              risk_level: s.current_risk_level,
              risk_score: score,
              channel,
              recipient: `${a.name} (${a.phone})`,
              status: "dry_run",
              payload: {
                distance_km: Number(dist.toFixed(1)),
                message_en: `[FIREGUARD ALERT] ${s.current_risk_level} (${score}/100) at ${s.name}.`,
                message_ne: `[फायरगार्ड चेतावनी] ${s.name} मा वन डढेलो जोखिम ${s.current_risk_level} (${score}/100)।`,
              },
              acked_by: null,
              acked_at: null,
              created_at: ts,
            };
            this.alerts.unshift(item);
            alertsCreated.push({ id: newId, channel, recipient: item.recipient, status: "dry_run" });
            mockWsBus.emit({
              type: "alert",
              site_id: s.id,
              ts,
              data: {
                alert_id: newId,
                channel,
                recipient: item.recipient,
                status: "dry_run",
                risk_level: s.current_risk_level,
              },
            });
          }
        }
        if (scenario === "fire_detected") {
          mockWsBus.emit({
            type: "detection",
            site_id: s.id,
            ts,
            data: { confidence: 0.91, confirmed: true, mock: true, simulated: true },
          });
        }
      }

      return {
        site_id: s.id,
        scenario,
        simulated: true,
        risk: {
          score,
          level: s.current_risk_level,
          model: "rules-v1",
          factors: buildMockFactors(s, scenario === "fire_detected"),
        },
        alerts_created: alertsCreated,
      };
    }

    return this.request("/demo/scenario", {
      method: "POST",
      body: JSON.stringify({ site_id: siteId, scenario }),
    });
  }

  async login(username: string, password: string): Promise<LoginResponse> {
    if (this.forceMock) {
      if (username === "admin" && password === "admin") {
        return { access_token: "mock-jwt-admin", token_type: "bearer", username: "admin", role: "admin" };
      }
      throw new Error("Invalid username or password (use admin / admin)");
    }
    return this.request("/auth/login", { method: "POST", body: JSON.stringify({ username, password }) });
  }

  async listStreams(): Promise<MonitoredStream[]> {
    if (this.forceMock) return structuredClone(this.streams);
    return this.request("/streams");
  }

  async startStream(input: {
    site_id: string;
    name: string;
    source_url: string;
    source_type?: string;
    interval_sec?: number;
  }): Promise<MonitoredStream> {
    if (this.forceMock) {
      const low = input.source_url.toLowerCase();
      const source_type = low.includes("youtube") || low.includes("youtu.be") ? "youtube" : "rtsp";
      const s: MonitoredStream = {
        stream_id: `str-${Date.now().toString(36)}`,
        name: input.name,
        site_id: input.site_id,
        source_type,
        source_url: input.source_url,
        interval_sec: input.interval_sec ?? 2.5,
        status: "running",
        frames_analyzed: 1,
        has_frame: false,
        started_at: new Date().toISOString(),
        last_detection: {
          prediction: "SUSPECTED_FIRE",
          is_real_fire: true,
          is_real_model: false,
          mock: true,
          provider: "mock_flame_cv",
          confidence: 0.78,
          confirmed: false,
          consecutive_hits: 1,
          ts: new Date().toISOString(),
        },
      };
      this.streams.unshift(s);
      return structuredClone(s);
    }
    return this.request("/streams/start", { method: "POST", body: JSON.stringify(input) });
  }

  async uploadVideoStream(file: File, siteId: string, name: string): Promise<MonitoredStream> {
    if (this.forceMock) {
      return this.startStream({ site_id: siteId, name, source_url: file.name, source_type: "video_file" });
    }
    const fd = new FormData();
    fd.append("file", file);
    fd.append("site_id", siteId);
    fd.append("name", name);
    return this.request("/streams/upload-video", { method: "POST", body: fd });
  }

  async stopStream(streamId: string): Promise<MonitoredStream> {
    if (this.forceMock) {
      const found = this.streams.find((x) => x.stream_id === streamId);
      if (found) found.status = "stopped";
      return structuredClone(found!);
    }
    return this.request(`/streams/${streamId}/stop`, { method: "POST" });
  }

  getStreamFrameUrl(streamId: string, tick: number): string {
    return `${API_BASE_URL}/api/v1/streams/${streamId}/frame?t=${tick}`;
  }

  async getDemoVoiceModels(): Promise<{
    ready: boolean;
    engine: string;
    default_voice: string;
    voices: Array<{ id: string; name: string; lang: string }>;
  }> {
    return this.request("/exhibition/voice/models");
  }

  async speakDemoVoiceBlob(script: string, voiceId: string, speed: number): Promise<Blob> {
    const res = await fetch(`${API_BASE_URL}/api/v1/exhibition/voice/speak`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ script, voice_id: voiceId, speed }),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.blob();
  }

  async askDemoVoiceAgent(input: {
    query: string;
    site_id?: string;
    voice_id?: string;
    speed?: number;
    usb_call_number?: string;
  }): Promise<{
    site_id: string;
    query: string;
    reply_text: string;
    action_taken: string;
    call_result?: { status: string; provider: string; detail: string; number: string } | null;
    voice_id: string;
    kokoro_ready: boolean;
    audio_url?: string | null;
  }> {
    return this.request("/exhibition/voice/ask", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async getExhibitionReadings(siteId = "site-chitwan-kasara"): Promise<ExhibitionReadings> {
    return this.request(`/exhibition/readings?site_id=${encodeURIComponent(siteId)}`);
  }

  async evaluateExhibition(
    siteId = "site-chitwan-kasara",
    options?: { allowCameraOnly?: boolean; usbCallNumber?: string }
  ): Promise<{
    site_id: string;
    decision: string;
    alerts_created: Array<{
      id: number;
      channel: string;
      recipient: string;
      status: string;
      provider?: string;
      detail?: string;
    }>;
  }> {
    const params = new URLSearchParams({ site_id: siteId });
    if (options?.allowCameraOnly) params.set("allow_camera_only", "true");
    if (options?.usbCallNumber?.trim()) params.set("usb_call_number", options.usbCallNumber.trim());
    return this.request(`/exhibition/evaluate?${params.toString()}`, { method: "POST" });
  }

  async getUsbPhoneStatus(): Promise<import("./types").UsbPhoneStatus> {
    return this.request("/exhibition/usb-phone/status");
  }

  async setupUsbCameraBridge(
    siteId = "site-chitwan-kasara",
    openOnPhone = true
  ): Promise<import("./types").UsbCameraBridgeResult> {
    return this.request("/exhibition/usb-phone/camera-bridge", {
      method: "POST",
      body: JSON.stringify({ site_id: siteId, open_on_phone: openOnPhone }),
    });
  }

  async placeUsbPhoneCall(input: {
    to_number: string;
    recipient_name?: string;
    site_id?: string;
    script?: string;
  }): Promise<{
    alert_id: number;
    site_id: string;
    recipient: string;
    status: string;
    provider: string;
    detail: string;
  }> {
    return this.request("/exhibition/usb-phone/call", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async setDemoUsbAutoCall(input: {
    enabled: boolean;
    phone_number: string;
    cooldown_sec?: number;
  }): Promise<{
    enabled: boolean;
    phone_number: string;
    cooldown_sec: number;
    last_result?: string | null;
  }> {
    return this.request("/exhibition/usb-phone/auto-call", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async getSerialStatus(): Promise<import("./types").SerialBridgeStatus> {
    return this.request("/exhibition/serial/status");
  }

  async connectSerialPort(port?: string, baud = 9600): Promise<import("./types").SerialBridgeStatus> {
    return this.request("/exhibition/serial/connect", {
      method: "POST",
      body: JSON.stringify({ port: port || null, baud }),
    });
  }

  async disconnectSerialPort(): Promise<import("./types").SerialBridgeStatus> {
    return this.request("/exhibition/serial/disconnect", { method: "POST" });
  }

  async toggleAiProcessing(enabled: boolean): Promise<import("./types").AiDetectorStatus> {
    return this.request("/exhibition/ai/toggle", {
      method: "POST",
      body: JSON.stringify({ enabled }),
    });
  }

  async updateExhibitionConfig(
    cfg: Partial<import("./types").ExhibitionConfig>
  ): Promise<import("./types").ExhibitionConfig> {
    return this.request("/exhibition/config", {
      method: "POST",
      body: JSON.stringify(cfg),
    });
  }

  async toggleBackendDemoMode(enabled: boolean): Promise<{ demo_mode: boolean }> {
    return this.request("/exhibition/demo-mode", {
      method: "POST",
      body: JSON.stringify({ enabled }),
    });
  }

  async getExhibitionEvents(
    siteId = "site-chitwan-kasara",
    limit = 25
  ): Promise<{ site_id: string; events: import("./types").ExhibitionEventItem[] }> {
    return this.request(`/exhibition/events?site_id=${encodeURIComponent(siteId)}&limit=${limit}`);
  }

  async resetExhibitionCamera(siteId = "site-chitwan-kasara"): Promise<{
    ok: boolean;
    site_id: string;
    cleared_detections: number;
    risk_score: number;
    risk_level: string;
  }> {
    return this.request(`/exhibition/camera/reset?site_id=${encodeURIComponent(siteId)}`, {
      method: "POST",
    });
  }

  async notifyNearestAuthority(input: {
    site_id?: string;
    custom_phone?: string;
    open_usb_sms?: boolean;
  }): Promise<import("./types").NotifyNearestAuthorityResult> {
    return this.request("/exhibition/notify-nearest-authority", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async runDemoTestSimulation(input: {
    site_id: string;
    scenario?: string;
    camera_conf?: number;
    temperature_c?: number;
    humidity_pct?: number;
    wind_speed_ms?: number;
    wind_dir_deg?: number;
    smoke_raw?: number;
  }): Promise<import("./types").DemoTestSimResult> {
    return this.request("/exhibition/test-simulation", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async speakDemoVoice(script: string, voiceId = "af_sarah"): Promise<Blob> {
    const resp = await fetch(`${API_BASE_URL}/api/v1/exhibition/voice/speak`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ script, voice_id: voiceId, speed: 1.04 }),
    });
    if (!resp.ok) {
      throw new Error(`TTS failed (${resp.status})`);
    }
    return resp.blob();
  }
}

export const apiClient = new ApiClient();
