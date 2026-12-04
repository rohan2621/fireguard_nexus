import type {
  AlertItem,
  Authority,
  Device,
  GeoJsonFeatureCollection,
  Hotspot,
  RiskFactor,
  RiskLevel,
  Site,
  SiteForecast,
  SpreadSimulationResult,
  TelemetryReading,
} from "./types";

export function scoreToLevel(score: number): RiskLevel {
  if (score >= 85) return "EXTREME";
  if (score >= 70) return "VERY_HIGH";
  if (score >= 50) return "HIGH";
  if (score >= 25) return "MODERATE";
  return "LOW";
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const RAW_SITES: Array<[string, string, string, string, number, number, number, number, "sensor" | "satellite" | "hybrid", number]> = [
  ["site-chitwan-kasara", "Chitwan National Park - Kasara", "Chitwan", "Bagmati", 27.5535, 84.3364, 180, 6, "hybrid", 44],
  ["site-chitwan-sauraha", "Chitwan Buffer Zone - Sauraha", "Chitwan", "Bagmati", 27.5811, 84.4956, 175, 5, "hybrid", 56],
  ["site-chitwan-madi", "Chitwan - Madi Valley Forest", "Chitwan", "Bagmati", 27.448, 84.312, 210, 14, "hybrid", 38],
  ["site-parsa-amlekhganj", "Parsa National Park - Amlekhganj", "Bara", "Madhesh", 27.285, 84.996, 310, 12, "hybrid", 64],
  ["site-parsa-rambhori", "Parsa - Rambhori Bhata", "Parsa", "Madhesh", 27.321, 84.842, 260, 10, "satellite", 52],
  ["site-bardiya-thakurdwara", "Bardiya National Park - Thakurdwara", "Bardiya", "Lumbini", 28.455, 81.251, 195, 4, "hybrid", 72],
  ["site-bardiya-chisapani", "Bardiya - Karnali Chisapani", "Bardiya", "Lumbini", 28.641, 81.281, 340, 22, "hybrid", 48],
  ["site-shuklaphanta-core", "Shuklaphanta National Park", "Kanchanpur", "Sudurpashchim", 28.842, 80.221, 170, 3, "satellite", 33],
  ["site-banke-kohalpur", "Banke National Park - Kohalpur", "Banke", "Lumbini", 28.204, 81.771, 220, 8, "hybrid", 61],
  ["site-shivapuri-panimuhan", "Shivapuri Nagarjun - Panimuhan", "Kathmandu", "Bagmati", 27.804, 85.371, 1780, 28, "hybrid", 29],
  ["site-shivapuri-sundarijal", "Shivapuri - Sundarijal Ridge", "Kathmandu", "Bagmati", 27.771, 85.424, 1920, 31, "hybrid", 34],
  ["site-phulchoki-godawari", "Phulchoki Forest - Godawari", "Lalitpur", "Bagmati", 27.589, 85.398, 2150, 34, "hybrid", 27],
  ["site-nagarjun-jamacho", "Nagarjun Forest - Jamacho", "Kathmandu", "Bagmati", 27.747, 85.265, 1850, 29, "satellite", 31],
  ["site-langtang-dhunche", "Langtang National Park - Dhunche", "Rasuwa", "Bagmati", 28.112, 85.296, 2050, 36, "satellite", 21],
  ["site-langtang-syabrubesi", "Langtang - Syabrubesi Slope", "Rasuwa", "Bagmati", 28.162, 85.338, 1650, 38, "satellite", 24],
  ["site-annapurna-ghandruk", "Annapurna Conservation - Ghandruk", "Kaski", "Gandaki", 28.377, 83.809, 2010, 33, "satellite", 19],
  ["site-annapurna-pokhara", "Panchase Protected Forest", "Kaski", "Gandaki", 28.215, 83.812, 1680, 27, "hybrid", 28],
  ["site-makwanpur-hetauda", "Makwanpur - Hetauda Churia Hills", "Makwanpur", "Bagmati", 27.429, 85.032, 520, 19, "hybrid", 58],
  ["site-makwanpur-daman", "Makwanpur - Daman Pine Forest", "Makwanpur", "Bagmati", 27.609, 85.091, 2280, 30, "satellite", 26],
  ["site-sindhuli-marin", "Sindhuli - Marin Valley Sal Forest", "Sindhuli", "Bagmati", 27.211, 85.792, 410, 17, "satellite", 54],
  ["site-udayapur-triyuga", "Udayapur - Triyuga Churia Range", "Udayapur", "Koshi", 26.792, 86.699, 380, 16, "satellite", 62],
  ["site-ilam-maipokhari", "Ilam - Mai Pokhari Forest", "Ilam", "Koshi", 27.007, 87.929, 2120, 25, "satellite", 18],
  ["site-koshi-tappu", "Koshi Tappu Wildlife Reserve", "Sunsari", "Koshi", 26.645, 87.015, 85, 2, "satellite", 36],
  ["site-palpa-tansen", "Palpa - Shreenagar Pine Forest", "Palpa", "Lumbini", 27.871, 83.546, 1380, 26, "satellite", 45],
  ["site-dang-ghorahi", "Dang - Churia Community Forest", "Dang", "Lumbini", 28.041, 82.486, 680, 18, "satellite", 67],
  ["site-surkhet-kakrebihar", "Surkhet - Kakrebihar Protected Forest", "Surkhet", "Karnali", 28.579, 81.621, 720, 15, "satellite", 51],
  ["site-rara-mugu", "Rara National Park - Mugu", "Mugu", "Karnali", 29.527, 82.078, 2990, 24, "satellite", 14],
  ["site-dhorpatan-baglung", "Dhorpatan Hunting Reserve", "Baglung", "Gandaki", 28.491, 83.051, 2850, 32, "satellite", 20],
  ["site-khaptad-doti", "Khaptad National Park", "Doti", "Sudurpashchim", 29.375, 81.148, 3020, 21, "satellite", 17],
  ["site-sagarmatha-namche", "Sagarmatha Buffer - Namche Pine", "Solukhumbu", "Koshi", 27.8069, 86.714, 3440, 35, "satellite", 15],
];

const nowIso = () => new Date().toISOString();

export const INITIAL_MOCK_SITES: Site[] = RAW_SITES.map(
  ([id, name, district, province, lat, lon, elevation_m, slope_deg, data_mode, score], idx) => ({
    id,
    name,
    district,
    province,
    lat,
    lon,
    elevation_m,
    slope_deg,
    data_mode,
    current_risk_score: score,
    current_risk_level: scoreToLevel(score),
    current_source: idx < 10 ? "sensor" : idx % 7 === 0 ? "stale" : "online",
    updated_at: nowIso(),
  })
);

export const INITIAL_MOCK_DEVICES: Device[] = [
  ...INITIAL_MOCK_SITES.slice(0, 10).map((s, i) => ({
    id: `sim-dev-${String(i + 1).padStart(2, "0")}`,
    site_id: s.id,
    name: `Simulated ESP32 Node ${String(i + 1).padStart(2, "0")} (${s.district})`,
    simulated: true,
    online: i !== 7,
    lat: s.lat,
    lon: s.lon,
    battery_pct: 94 - i * 4,
    last_seen_at: new Date(Date.now() - (i === 7 ? 12 : 0.2) * 60000).toISOString(),
    last_readings: {
      temperature_c: Number((24 + (s.current_risk_score / 100) * 14).toFixed(1)),
      humidity_pct: Number((68 - (s.current_risk_score / 100) * 42).toFixed(1)),
      wind_speed_ms: Number((2.1 + (s.current_risk_score / 100) * 7.5).toFixed(1)),
    },
  })),
  {
    id: "arduino-uno-exhibition",
    site_id: "site-chitwan-kasara",
    name: "Arduino Uno Exhibition Node (DHT + MQ-2)",
    simulated: false,
    online: true,
    lat: 27.5535,
    lon: 84.3364,
    battery_pct: 100,
    last_seen_at: new Date().toISOString(),
    last_readings: { temperature_c: 28.4, humidity_pct: 51.0, wind_speed_ms: 3.4 },
  },
];

export const INITIAL_MOCK_AUTHORITIES: Authority[] = [
  { id: 17, name: "Joel (Main Authority)", type: "forest_office", phone: "+9779707189675", lat: 27.5535, lon: 84.3364, district: "Chitwan", active: true },
  { id: 1, name: "Division Forest Office Chitwan", type: "forest_office", phone: "+977-9800000001", lat: 27.6833, lon: 84.4333, district: "Chitwan", active: true },
  { id: 2, name: "Bharatpur Fire Station", type: "fire_station", phone: "+977-9800000002", lat: 27.678, lon: 84.435, district: "Chitwan", active: true },
  { id: 3, name: "Parsa National Park HQ", type: "forest_office", phone: "+977-9800000003", lat: 27.278, lon: 84.991, district: "Bara", active: true },
  { id: 4, name: "Hetauda Fire Brigade", type: "fire_station", phone: "+977-9800000004", lat: 27.428, lon: 85.033, district: "Makwanpur", active: true },
  { id: 5, name: "Shivapuri Ranger Post", type: "forest_office", phone: "+977-9800000005", lat: 27.798, lon: 85.369, district: "Kathmandu", active: true },
  { id: 6, name: "Kathmandu Juddha Barun Yantra", type: "fire_station", phone: "+977-9800000006", lat: 27.704, lon: 85.307, district: "Kathmandu", active: true },
  { id: 7, name: "Lalitpur Metropolitan Fire Station", type: "fire_station", phone: "+977-9800000007", lat: 27.671, lon: 85.324, district: "Lalitpur", active: true },
  { id: 8, name: "Bardiya National Park HQ", type: "forest_office", phone: "+977-9800000008", lat: 28.451, lon: 81.248, district: "Bardiya", active: true },
  { id: 9, name: "Nepalgunj Fire & Rescue", type: "fire_station", phone: "+977-9800000009", lat: 28.05, lon: 81.6167, district: "Banke", active: true },
  { id: 10, name: "Pokhara Fire Brigade", type: "fire_station", phone: "+977-9800000010", lat: 28.2096, lon: 83.9856, district: "Kaski", active: true },
  { id: 11, name: "Division Forest Office Rasuwa", type: "forest_office", phone: "+977-9800000011", lat: 28.11, lon: 85.294, district: "Rasuwa", active: true },
  { id: 12, name: "District Police Office Sindhuli", type: "police", phone: "+977-9800000012", lat: 27.256, lon: 85.971, district: "Sindhuli", active: true },
  { id: 13, name: "Ilam Division Forest Office", type: "forest_office", phone: "+977-9800000013", lat: 26.911, lon: 87.926, district: "Ilam", active: true },
  { id: 14, name: "Surkhet Fire Station", type: "fire_station", phone: "+977-9800000014", lat: 28.6, lon: 81.617, district: "Surkhet", active: true },
  { id: 15, name: "Mahendranagar Fire & Police", type: "police", phone: "+977-9800000015", lat: 28.964, lon: 80.177, district: "Kanchanpur", active: true },
  { id: 16, name: "Ward 4 Community Forest Post", type: "ward_office", phone: "+977-9800000016", lat: 27.595, lon: 85.388, district: "Lalitpur", active: true },
];

export const INITIAL_MOCK_ALERTS: AlertItem[] = [
  {
    id: 1,
    site_id: "site-bardiya-thakurdwara",
    authority_id: 8,
    risk_level: "VERY_HIGH",
    risk_score: 72,
    channel: "sms",
    recipient: "Bardiya National Park HQ (+977-9800000008)",
    status: "dry_run",
    payload: {
      message_en: "[FIREGUARD ALERT] VERY_HIGH (72/100) at Bardiya National Park - Thakurdwara.",
      message_ne: "[फायरगार्ड चेतावनी] बर्दिया राष्ट्रिय निकुञ्जमा डढेलो जोखिम VERY_HIGH (72/100)।",
      distance_km: 0.5,
    },
    acked_by: null,
    acked_at: null,
    created_at: new Date(Date.now() - 18 * 60000).toISOString(),
  },
  {
    id: 2,
    site_id: "site-bardiya-thakurdwara",
    authority_id: 9,
    risk_level: "VERY_HIGH",
    risk_score: 72,
    channel: "call",
    recipient: "Nepalgunj Fire & Rescue (+977-9800000009)",
    status: "dry_run",
    payload: {
      voice_script: "Attention FireGuard responder. VERY_HIGH fire alert at Bardiya Thakurdwara.",
      distance_km: 57.4,
    },
    acked_by: null,
    acked_at: null,
    created_at: new Date(Date.now() - 18 * 60000).toISOString(),
  },
];

export const INITIAL_MOCK_HOTSPOTS: Hotspot[] = [
  { lat: 28.442, lon: 81.268, brightness: 336.4, confidence: "high", acq_date: "2026-11-30", acq_time: "0842", satellite: "VIIRS", source: "online" },
  { lat: 27.311, lon: 84.978, brightness: 328.1, confidence: "nominal", acq_date: "2026-11-30", acq_time: "0842", satellite: "VIIRS", source: "online" },
  { lat: 28.055, lon: 82.495, brightness: 341.0, confidence: "high", acq_date: "2026-11-30", acq_time: "0840", satellite: "VIIRS", source: "online" },
  { lat: 26.805, lon: 86.712, brightness: 322.5, confidence: "nominal", acq_date: "2026-11-30", acq_time: "0839", satellite: "MODIS", source: "stale" },
];

export function buildMockFactors(site: Site, confirmedDet = false): RiskFactor[] {
  const s = site.current_risk_score;
  const temp = Number((20 + (s / 100) * 20).toFixed(1));
  const hum = Number((75 - (s / 100) * 55).toFixed(1));
  const wind = Number((1.5 + (s / 100) * 10).toFixed(1));
  const factors: RiskFactor[] = [
    { name: "temperature_c", value: temp, contribution: Number(((s * 0.28)).toFixed(1)) },
    { name: "humidity_pct", value: hum, contribution: Number(((s * 0.27)).toFixed(1)) },
    { name: "wind_speed_ms", value: wind, contribution: Number(((s * 0.16)).toFixed(1)) },
    { name: "days_since_rain", value: Math.round((s / 100) * 11), contribution: Number(((s * 0.12)).toFixed(1)) },
    { name: "soil_moisture", value: Number((0.36 - (s / 100) * 0.28).toFixed(2)), contribution: Number(((s * 0.08)).toFixed(1)) },
    { name: "slope_deg", value: site.slope_deg, contribution: Number((site.slope_deg * 0.2).toFixed(1)) },
    { name: "season_factor", value: "dry_winter", contribution: 3.0 },
  ];
  if (confirmedDet) {
    factors.push({ name: "confirmed_detection_override", value: true, contribution: 18.0 });
  }
  return factors;
}

export function buildMockHistory(site: Site, hours = 24): TelemetryReading[] {
  const pts: TelemetryReading[] = [];
  const baseTemp = 21 + (site.current_risk_score / 100) * 14;
  const baseHum = 72 - (site.current_risk_score / 100) * 45;
  for (let i = hours; i >= 0; i--) {
    const t = new Date(Date.now() - i * 3600000);
    const diurnal = Math.sin(((24 - i) / 24) * Math.PI * 2) * 3.5;
    pts.push({
      id: hours - i + 1,
      site_id: site.id,
      device_id: site.current_source === "sensor" ? "sim-dev-01" : null,
      ts: t.toISOString(),
      source: site.current_source,
      simulated: site.current_source === "sensor",
      temperature_c: Number((baseTemp + diurnal).toFixed(1)),
      humidity_pct: Number(Math.max(12, Math.min(95, baseHum - diurnal * 2.2)).toFixed(1)),
      wind_speed_ms: Number((2.2 + ((i * 7) % 5) * 0.9 + (site.current_risk_score / 100) * 3).toFixed(1)),
      wind_dir_deg: 225,
      precip_7d_mm: 2.0,
      soil_moisture: 0.21,
      battery_pct: 91,
    });
  }
  return pts;
}

export function buildMockForecast(site: Site): SiteForecast {
  const baseTemp = 22 + (site.current_risk_score / 100) * 12;
  const baseHum = 68 - (site.current_risk_score / 100) * 38;
  const forecast_48h = Array.from({ length: 24 }, (_, idx) => {
    const h = idx * 2;
    const wave = Math.sin((h / 24) * Math.PI * 2) * 4;
    return {
      time: new Date(Date.now() + h * 3600000).toISOString(),
      temperature_c: Number((baseTemp + wave).toFixed(1)),
      humidity_pct: Number(Math.max(15, baseHum - wave * 2.5).toFixed(1)),
      wind_speed_ms: Number((2.5 + (idx % 4) * 1.1).toFixed(1)),
      precipitation_mm: idx === 20 ? 1.4 : 0,
    };
  });
  return {
    site_id: site.id,
    site_name: site.name,
    source: "online",
    elevation_m: site.elevation_m,
    current: {
      temperature_c: Number(baseTemp.toFixed(1)),
      humidity_pct: Number(baseHum.toFixed(1)),
      wind_speed_ms: 4.1,
      wind_dir_deg: 230,
      precip_7d_mm: 2.4,
      soil_moisture: 0.19,
    },
    forecast_48h,
  };
}

export function buildMockGrid(
  minLon: number,
  minLat: number,
  maxLon: number,
  maxLat: number,
  sites: Site[]
): GeoJsonFeatureCollection {
  const step = 0.08;
  const features: GeoJsonFeatureCollection["features"] = [];
  for (let lat = minLat; lat < maxLat; lat += step) {
    for (let lon = minLon; lon < maxLon; lon += step) {
      const cLat = lat + step / 2;
      const cLon = lon + step / 2;
      let wSum = 0;
      let vSum = 0;
      for (const s of sites) {
        const d = Math.max(2, haversineKm(cLat, cLon, s.lat, s.lon));
        if (d < 85) {
          const w = 1 / (d * d);
          wSum += w;
          vSum += w * s.current_risk_score;
        }
      }
      if (wSum === 0) continue;
      const score = Number(Math.min(100, vSum / wSum).toFixed(1));
      features.push({
        type: "Feature",
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [lon, lat],
              [lon + step, lat],
              [lon + step, lat + step],
              [lon, lat + step],
              [lon, lat],
            ],
          ],
        },
        properties: { score, level: scoreToLevel(score) },
      });
    }
  }
  return { type: "FeatureCollection", features };
}

export function buildMockSpread(
  lat: number,
  lon: number,
  windSpeedMs: number,
  windDirDeg: number,
  humidityPct: number,
  slopeDeg: number,
  sites: Site[],
  authorities: Authority[]
): SpreadSimulationResult {
  const dryness = Math.max(0.3, (100 - humidityPct) / 60);
  const slopeFactor = 1 + Math.min(1.5, slopeDeg / 30);
  const headRos = Math.max(0.5, (0.5 + windSpeedMs * 0.35) * dryness * slopeFactor);
  const spreadBearing = (windDirDeg + 180) % 360;

  const dest = (plat: number, plon: number, brngDeg: number, distKm: number): [number, number] => {
    const R = 6371;
    const b = (brngDeg * Math.PI) / 180;
    const lat1 = (plat * Math.PI) / 180;
    const lon1 = (plon * Math.PI) / 180;
    const d = distKm / R;
    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b));
    const lon2 = lon1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
    return [Number(((lon2 * 180) / Math.PI).toFixed(5)), Number(((lat2 * 180) / Math.PI).toFixed(5))];
  };

  const features = [30, 60, 120].map((minutes) => {
    const h = minutes / 60;
    const aHead = headRos * h;
    const aBack = aHead * 0.15;
    const bFlank = aHead * 0.38;
    const shift = (aHead - aBack) / 2;
    const semiMajor = (aHead + aBack) / 2;
    const [cLon, cLat] = dest(lat, lon, spreadBearing, shift);
    const ring: number[][] = [];
    for (let i = 0; i <= 36; i++) {
      const th = (2 * Math.PI * i) / 36;
      const x = semiMajor * Math.cos(th);
      const y = bFlank * Math.sin(th);
      const dist = Math.hypot(x, y);
      const ang = (spreadBearing + (Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
      ring.push(dest(cLat, cLon, ang, dist));
    }
    return {
      type: "Feature" as const,
      geometry: { type: "Polygon" as const, coordinates: [ring] },
      properties: {
        minutes,
        head_distance_km: Number(aHead.toFixed(2)),
        spread_bearing_deg: Number(spreadBearing.toFixed(1)),
      },
    };
  });

  const maxDist = headRos * 2 + 2;
  const sites_at_risk = sites
    .map((s) => ({ id: s.id, name: s.name, district: s.district, distance_km: Number(haversineKm(lat, lon, s.lat, s.lon).toFixed(2)) }))
    .filter((s) => s.distance_km <= maxDist);

  const authorities_nearby = authorities
    .map((a) => ({ id: a.id, name: a.name, type: a.type, phone: a.phone, distance_km: Number(haversineKm(lat, lon, a.lat, a.lon).toFixed(2)) }))
    .sort((a, b) => a.distance_km - b.distance_km)
    .slice(0, 5);

  return {
    disclaimer: "Simplified wind-elongated ellipse model for rapid emergency visualization; not a research-grade fire physics simulator.",
    origin: { lat, lon },
    polygons: { type: "FeatureCollection", features },
    sites_at_risk,
    authorities_nearby,
  };
}
