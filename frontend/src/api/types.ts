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
  frame_w?: number;
  frame_h?: number;
}

export interface DetectResult {
  detection_id: number;
  site_id?: string | null;
  camera_id: string;
  mock: boolean;
  is_real_model?: boolean;
  is_real_fire?: boolean;
  prediction?: "REAL_FIRE" | "SUSPECTED_FIRE" | "NO_FIRE";
  provider?: string;
  confirmed: boolean;
  consecutive_hits: number;
  confidence: number;
  boxes: DetectionBox[];
  frame_width?: number;
  frame_height?: number;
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

export interface MonitoredStream {
  stream_id: string;
  name: string;
  site_id: string;
  source_type: "youtube" | "rtsp" | "video_file" | "http_snapshot";
  source_url: string;
  interval_sec: number;
  status: "running" | "stopped" | "error";
  error?: string | null;
  frames_analyzed: number;
  has_frame?: boolean;
  started_at: string;
  last_detection?: {
    prediction: "REAL_FIRE" | "SUSPECTED_FIRE" | "NO_FIRE";
    is_real_fire: boolean;
    is_real_model: boolean;
    mock: boolean;
    provider: string;
    confidence: number;
    confirmed: boolean;
    consecutive_hits: number;
    ts: string;
  } | null;
}

export type WsEventType =
  | "telemetry"
  | "risk_update"
  | "alert"
  | "detection"
  | "hotspot"
  | "device_status";

export type SystemVerificationState =
  | "NORMAL"
  | "IMAGE_WARNING"
  | "SENSOR_WARNING"
  | "POSSIBLE_FIRE"
  | "FIRE_CONFIRMED"
  | "SENSOR_OFFLINE"
  | "CAMERA_OFFLINE"
  | "SYSTEM_ERROR";

export interface SerialBridgeStatus {
  connected: boolean;
  port: string | null;
  baud: number;
  packets_received: number;
  invalid_packets: number;
  last_packet_at: string | null;
  last_error: string | null;
  last_reading?: Record<string, unknown> | null;
  available_ports: Array<{
    port: string;
    description: string;
    hwid: string;
    likely_arduino: string;
  }>;
}

export interface AiDetectorStatus {
  model_loaded: boolean;
  model_status: string;
  provider: string;
  weights_path: string;
  processing_enabled: boolean;
  frames_processed: number;
  last_inference_ms: number | null;
  last_processed_at: string | null;
  last_error: string | null;
}

export interface ExhibitionConfig {
  camera_warn_conf: number;
  camera_confirm_conf: number;
  temp_threshold_c: number;
  humidity_dry_threshold_pct: number;
  smoke_threshold_raw: number;
  sensor_stale_minutes: number;
  camera_stale_minutes: number;
  demo_mode?: boolean;
}

export interface ExhibitionEventItem {
  kind: "detection" | "telemetry" | "alert";
  id: string;
  ts: string;
  title: string;
  detail: string;
  status: string;
  mock: boolean;
}

export interface ExhibitionReadings {
  site_id: string;
  site_name: string;
  camera: {
    has_reading: boolean;
    camera_id: string | null;
    confidence: number | null;
    confirmed: boolean;
    prediction: "REAL_FIRE" | "SUSPECTED_FIRE" | "NO_FIRE" | "NO_DATA";
    mock: boolean;
    boxes_count: number;
    boxes?: DetectionBox[];
    frame_width?: number;
    frame_height?: number;
    has_frame: boolean;
    frame_url?: string | null;
    camera_fresh?: boolean;
    ts?: string | null;
  };
  thermometer: {
    has_reading: boolean;
    device_id: string | null;
    temperature_c: number | null;
    humidity_pct: number | null;
    wind_speed_ms: number | null;
    heat_spike: boolean;
    sensor_fresh: boolean;
    ts?: string | null;
  };
  smoke_detector: {
    has_reading: boolean;
    device_id: string | null;
    smoke_raw: number | null;
    smoke_detected: boolean;
    ts?: string | null;
  };
  calculated_risk: {
    score: number;
    level: RiskLevel;
    system_state?: SystemVerificationState;
    decision_explanation?: string;
    active_sensors: number;
    active_max: number;
    real_fire: boolean;
    breakdown: {
      camera_pts: number;
      camera_max: number;
      thermometer_pts: number;
      thermometer_max: number;
      smoke_pts: number;
      smoke_max: number;
    };
    consensus: {
      camera_positive: boolean;
      thermometer_positive: boolean;
      smoke_positive: boolean;
      positive_count: number;
      decision: string;
    };
  };
  impact_estimate?: FireImpactEstimate | null;
  thresholds?: ExhibitionConfig;
  system_overview?: {
    operational_status: string;
    demo_mode: boolean;
    arduino_connected: boolean;
    arduino_port: string | null;
    ai: AiDetectorStatus;
    last_image_at: string | null;
    last_sensor_at: string | null;
  };
  site_risk: {
    score: number;
    level: RiskLevel;
    source: string;
  };
}

export interface UsbPhoneStatus {
  adb_installed: boolean;
  adb_path: string | null;
  connected: boolean;
  state: "connected" | "unauthorized" | "offline" | "disconnected" | "adb_missing" | "adb_error";
  serial: string | null;
  model: string | null;
  device_name: string | null;
  battery_level: number | null;
  carrier: string | null;
  reverse_ports: string[];
  camera_bridge_ready: boolean;
  phone_camera_url: string;
  auto_call: {
    enabled: boolean;
    phone_number: string;
    cooldown_sec: number;
    last_result?: string | null;
  };
  hint: string;
}

export interface EconomicHorizonEstimate {
  hectares: number;
  timber_loss_npr: number;
  ecology_loss_npr: number;
  suppression_cost_npr: number;
  total_npr: number;
  total_usd: number;
  formatted_npr: string;
}

export interface FireImpactEstimate {
  weather_inputs: {
    humidity_pct: number;
    humidity_source: string;
    wind_speed_ms: number;
    wind_dir_deg: number;
    slope_deg: number;
  };
  head_ros_kmh: number;
  spread_bearing_deg: number;
  horizons: Record<
    string,
    {
      head_km: number;
      area_km2: number;
      area_hectares: number;
    }
  >;
  economic_impact: {
    currency: string;
    fx_npr_per_usd: number;
    severity_multiplier: number;
    horizon_60m: EconomicHorizonEstimate;
    horizon_120m: EconomicHorizonEstimate;
    methodology: string;
  };
  brigade_dispatch?: {
    fire_brigades_needed: number;
    firefighters_needed: number;
    water_tankers_needed: number;
    priority: "CRITICAL" | "HIGH" | "MODERATE";
    basis: string;
  };
  sites_at_risk: Array<{ id: string; name: string; district: string; distance_km: number }>;
  authorities_nearby: Array<{ id: number; name: string; type: string; phone: string; distance_km: number }>;
  disclaimer: string;
}

export interface DemoTestSimResult {
  simulated: boolean;
  sms_sent: boolean;
  scenario: string;
  site: {
    id: string;
    name: string;
    district: string;
    province: string;
    lat: number;
    lon: number;
    slope_deg: number;
  };
  inputs: {
    site_id: string;
    scenario: string;
    camera_conf: number;
    temperature_c: number;
    humidity_pct: number;
    wind_speed_ms: number;
    wind_dir_deg: number;
    smoke_raw: number;
  };
  risk: ExhibitionReadings["calculated_risk"];
  impact: FireImpactEstimate;
  nearest_authority: { id: number; name: string; type: string; phone: string; distance_km: number } | null;
  voice_summary: string;
}

export interface NotifyNearestAuthorityResult {
  ok: boolean;
  site_id: string;
  site_name: string;
  risk_score: number;
  risk_level: RiskLevel;
  nearest_authority: {
    id: number;
    name: string;
    phone: string;
    distance_km: number;
  };
  alerts_sent: Array<{
    alert_id: number;
    recipient: string;
    phone: string;
    distance_km: number;
    status: string;
    provider: string;
    detail: string;
  }>;
  sms_preview: string;
  usb_sms_result?: { status: string; provider: string; detail: string } | null;
  impact_estimate: FireImpactEstimate;
}

export interface UsbCameraBridgeResult {
  ok: boolean;
  serial: string;
  model: string | null;
  phone_camera_url: string;
  ip_webcam_local_url: string;
  reverse_ports: string[];
  opened_on_phone: boolean;
  detail: string;
}

export interface WsEvent {
  type: WsEventType;
  site_id: string;
  data: Record<string, unknown>;
  ts: string;
}
