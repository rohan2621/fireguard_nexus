export type DataMode = "sensor" | "satellite" | "hybrid";
export type SourceType = "sensor" | "online" | "stale";
export type RiskLevel = "LOW" | "MODERATE" | "HIGH" | "VERY_HIGH" | "EXTREME";
export type AuthorityType = "forest_office" | "fire_station" | "police" | "ward_office";
export type ScenarioType = "normal" | "dry_wind" | "fire_detected" | "reset";

export interface RiskFactor {
  name: string;
  value: string | number | boolean;
  contribution: number;
}

export interface Site {
  id: string;
  name: string;
  district: string;
  province: string;
  lat: number;
  lon: number;
  elevation_m: number;
  slope_deg: number;
  data_mode: DataMode;
  current_risk_score: number;
  current_risk_level: RiskLevel;
  current_source: SourceType;
  updated_at: string;
}

export interface SiteCreateInput {
  id?: string;
  name: string;
  district: string;
  province?: string;
  lat: number;
  lon: number;
  elevation_m?: number;
  slope_deg?: number;
  data_mode?: DataMode;
}

export interface SiteRisk {
  score: number;
  level: RiskLevel;
  factors: RiskFactor[];
  source: SourceType;
  model: string;
  updated_at: string;
}

export interface TelemetryReading {
  id: number;
  site_id: string;
  device_id?: string | null;
  ts: string;
  source: SourceType;
  simulated: boolean;
  temperature_c: number;
  humidity_pct: number;
  wind_speed_ms: number;
  wind_dir_deg?: number | null;
  precip_7d_mm?: number | null;
  soil_moisture?: number | null;
  battery_pct?: number | null;
}

export interface TelemetryPayload {
  device_id: string;
  ts?: string;
  temperature_c: number;
  humidity_pct: number;
  wind_speed_ms: number;
  wind_dir_deg?: number;
  smoke_raw?: number;
  battery_pct?: number;
  lat?: number;
  lon?: number;
}

export interface ForecastPoint {
  time: string;
  temperature_c: number | null;
  humidity_pct: number | null;
  wind_speed_ms: number | null;
  precipitation_mm: number;
}

export interface SiteForecast {
  site_id: string;
  site_name: string;
  source: SourceType;
  elevation_m: number;
  current: {
    temperature_c: number;
    humidity_pct: number;
    wind_speed_ms: number;
    wind_dir_deg: number;
    precip_7d_mm: number;
    soil_moisture: number;
  };
  forecast_48h: ForecastPoint[];
}

export interface Device {
  id: string;
  site_id: string;
  name: string;
  simulated: boolean;
  online: boolean;
  lat?: number | null;
  lon?: number | null;
  battery_pct?: number | null;
  last_seen_at?: string | null;
  last_readings?: {
    temperature_c: number;
    humidity_pct: number;
    wind_speed_ms: number;
  };
}

export interface Authority {
  id: number;
  name: string;
  type: AuthorityType;
  phone: string;
  lat: number;
  lon: number;
  district: string;
  active: boolean;
}

export interface AlertItem {
  id: number;
  site_id: string;
  authority_id?: number | null;
  risk_level: RiskLevel;
  risk_score: number;
  channel: "sms" | "call";
  recipient: string;
  status: "dry_run" | "sent" | "failed" | "acked";
  payload: Record<string, unknown>;
  acked_by?: string | null;
  acked_at?: string | null;
  created_at: string;
}

export interface Hotspot {
  lat: number;
  lon: number;
  brightness: number;
  confidence: string;
  acq_date: string;
  acq_time: string;
  satellite: string;
  source: SourceType;
}

export interface GeoJsonFeatureCollection {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    geometry: {
      type: "Polygon";
      coordinates: number[][][];
    };
    properties: Record<string, unknown>;
  }>;
  properties?: Record<string, unknown>;
}

export interface SpreadSimulationResult {
  disclaimer: string;
  origin: { lat: number; lon: number };
  polygons: GeoJsonFeatureCollection;
  sites_at_risk: Array<{ id: string; name: string; district: string; distance_km: number }>;
  authorities_nearby: Array<{ id: number; name: string; type: string; phone: string; distance_km: number }>;
}

export interface DetectionBox {
  label: string;
  confidence: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface DetectResult {
  detection_id: number;
  site_id?: string | null;
  camera_id: string;
  mock: boolean;
  confirmed: boolean;
  consecutive_hits: number;
  confidence: number;
  boxes: DetectionBox[];
  annotated_image_path?: string | null;
  alerts_triggered: number;
}

export interface DemoScenarioResult {
  site_id: string;
  scenario: ScenarioType;
  simulated: boolean;
  risk: {
    score: number;
    level: RiskLevel;
    model: string;
    factors: RiskFactor[];
  };
  alerts_created: Array<{ id: number; channel: string; recipient: string; status: string }>;
}

export interface StatsSummary {
  sites_by_level: Record<RiskLevel, number>;
  active_alerts: number;
  devices_online: number;
  avg_risk: number;
}

export interface LoginResponse {
  access_token: string;
  token_type: string;
  username: string;
  role: string;
}

export type WsEventType =
  | "telemetry"
  | "risk_update"
  | "alert"
  | "detection"
  | "hotspot"
  | "device_status";

export interface WsEvent {
  type: WsEventType;
  site_id: string;
  data: Record<string, unknown>;
  ts: string;
}
