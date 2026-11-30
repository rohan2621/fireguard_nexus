"""Explainable forest-fire risk engine (0-100) behind RiskModel interface.

Includes:
- `CivilEngRiskModel` (`civil-eng-v1`): Civil & wildland-fire engineering model using
  Magnus-Tetens Vapor Pressure Deficit (VPD), Equilibrium Moisture Content (EMC),
  Rothermel terrain slope factor phi_S = 5.275 * tan^2(slope), wind coupling phi_W,
  and an explicit `is_real_fire` detection gate that switches to Byram fireline
  intensity / spread-hazard scoring when fire is confirmed or detected.
- `RulesV1RiskModel` (`rules-v1`): Baseline weighted rule model.
"""

import math
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.config import get_settings
from app.db.repository import haversine_km

RISK_LEVELS = ["LOW", "MODERATE", "HIGH", "VERY_HIGH", "EXTREME"]
LEVEL_RANK = {lvl: idx for idx, lvl in enumerate(RISK_LEVELS)}


def score_to_level(score: float) -> str:
    if score >= 85.0:
        return "EXTREME"
    if score >= 70.0:
        return "VERY_HIGH"
    if score >= 50.0:
        return "HIGH"
    if score >= 25.0:
        return "MODERATE"
    return "LOW"


@dataclass
class RiskInput:
    temperature_c: float
    humidity_pct: float
    wind_speed_ms: float
    days_since_rain: float = 5.0
    soil_moisture: float = 0.25
    slope_deg: float = 15.0
    month: Optional[int] = None
    firms_hotspots_10km: int = 0
    min_hotspot_distance_km: Optional[float] = None
    confirmed_detection_15m: bool = False
    is_real_fire: bool = False


@dataclass
class RiskFactor:
    name: str
    value: Any
    contribution: float


@dataclass
class RiskPrediction:
    score: float
    level: str
    factors: List[RiskFactor] = field(default_factory=list)
    model: str = "civil-eng-v1"


class RiskModel(ABC):
    """Interface for fire risk prediction models (civil-eng-v1, rules-v1, or future ML)."""

    @property
    @abstractmethod
    def model_name(self) -> str: ...

    @abstractmethod
    def predict(self, data: RiskInput) -> RiskPrediction: ...


class CivilEngRiskModel(RiskModel):
    """Civil & wildland-fire engineering risk algorithm gated by `is_real_fire`.

    1. First checks whether fire evidence (`is_real_fire` / `confirmed_detection_15m` /
       FIRMS hotspot <= 3 km) is active.
    2. Computes thermodynamic drying force (Magnus-Tetens VPD in kPa) and fine-fuel
       Equilibrium Moisture Content (EMC %).
    3. Computes Nepal mountain terrain acceleration using Rothermel's slope term
       `phi_S = 5.275 * tan^2(theta)` and wind coupling `phi_W`.
    4. When `is_real_fire` is True, elevates into Active Fire Hazard mode and computes
       estimated Rate of Spread (`ros_kmh`) and Byram Fireline Intensity (`fireline_intensity_kwm`).
    """

    @property
    def model_name(self) -> str:
        return "civil-eng-v1"

    def predict(self, data: RiskInput) -> RiskPrediction:
        month = data.month or datetime.now(timezone.utc).month

        # 1. Magnus-Tetens saturation vapor pressure (kPa) & Vapor Pressure Deficit (VPD)
        t = data.temperature_c
        rh = max(5.0, min(100.0, data.humidity_pct))
        es_kpa = 0.6108 * math.exp((17.27 * t) / (t + 237.3))
        vpd_kpa = max(0.0, es_kpa * (1.0 - rh / 100.0))
        vpd_pts = min(24.0, vpd_kpa * 6.0)  # 4.0+ kPa -> max 24 pts

        # 2. Fine-fuel Equilibrium Moisture Content (EMC %, Simard approximation)
        if rh <= 10.0:
            emc_pct = 0.03229 + 0.281073 * rh - 0.000578 * rh * t
        elif rh <= 50.0:
            emc_pct = 2.22749 + 0.160107 * rh - 0.01478 * t
        else:
            emc_pct = 21.0606 + 0.005565 * (rh**2) - 0.00035 * rh * t - 0.483199 * rh
        emc_pct = max(1.5, min(30.0, emc_pct))
        # Drier fuel (<12% EMC) drives ignition probability (0 - 20 pts)
        emc_pts = max(0.0, min(20.0, (18.0 - emc_pct) * (20.0 / 15.0)))

        # 3. Rothermel civil-terrain slope factor phi_S = 5.275 * tan^2(theta)
        clamped_slope = max(0.0, min(45.0, data.slope_deg))
        tan_theta = math.tan(math.radians(clamped_slope))
        phi_s = 5.275 * (tan_theta**2)
        slope_pts = min(14.0, phi_s * 2.6)

        # 4. Wind spread-coupling factor phi_W
        wind = max(0.0, data.wind_speed_ms)
        phi_w = 0.25 * (wind**1.25)
        wind_pts = min(16.0, phi_w * 2.4)

        # 5. Sub-surface drought & soil moisture deficit (0 - 16 pts)
        rain_pts = max(0.0, min(10.0, data.days_since_rain * 1.0))
        soil_pts = max(0.0, min(6.0, (0.40 - data.soil_moisture) * (6.0 / 0.35)))

        # 6. Nepal seasonal factor (peak Mar-May, winter dry bump Nov-Feb)
        if month in (3, 4, 5):
            season_pts = 7.0
            season_label = "peak_pre_monsoon"
        elif month in (11, 12, 1, 2):
            season_pts = 3.0
            season_label = "dry_winter"
        else:
            season_pts = 0.0
            season_label = "monsoon_post"

        # Estimated spread velocity (km/h) & Byram Fireline Intensity proxy (kW/m)
        base_ros_kmh = 0.35 * (1.0 + phi_w + phi_s) * max(0.3, (18.0 - emc_pct) / 10.0)
        fireline_intensity_kwm = round(18000.0 * 0.8 * (base_ros_kmh / 3.6) * 0.12, 1)

        pre_fire_score = vpd_pts + emc_pts + slope_pts + wind_pts + rain_pts + soil_pts + season_pts

        fire_gate_active = data.is_real_fire or data.confirmed_detection_15m
        hotspot_close = data.min_hotspot_distance_km is not None and data.min_hotspot_distance_km <= 3.0

        factors = [
            RiskFactor("vpd_kpa", round(vpd_kpa, 2), round(vpd_pts, 1)),
            RiskFactor("fuel_emc_pct", round(emc_pct, 1), round(emc_pts, 1)),
            RiskFactor("slope_factor_phi_s", round(phi_s, 2), round(slope_pts, 1)),
            RiskFactor("wind_factor_phi_w", round(phi_w, 2), round(wind_pts, 1)),
            RiskFactor("days_since_rain", round(data.days_since_rain, 1), round(rain_pts, 1)),
            RiskFactor("soil_moisture", round(data.soil_moisture, 3), round(soil_pts, 1)),
            RiskFactor("season_factor", season_label, round(season_pts, 1)),
            RiskFactor("is_real_fire_gate", fire_gate_active, 0.0),
        ]

        if data.firms_hotspots_10km > 0:
            hs_pts = min(15.0, data.firms_hotspots_10km * 5.0)
            pre_fire_score += hs_pts
            factors.append(RiskFactor("firms_hotspots_10km", data.firms_hotspots_10km, round(hs_pts, 1)))

        score = max(0.0, min(100.0, pre_fire_score))

        # Gate 2: If a real fire is detected/confirmed, switch to Active Fire Hazard intensity scoring
        if fire_gate_active:
            intensity_boost = min(25.0, fireline_intensity_kwm / 80.0)
            active_score = max(score, 75.0 + intensity_boost * 0.6)
            override_pts = max(0.0, active_score - score)
            score = min(100.0, active_score)
            factors.append(RiskFactor("fireline_intensity_kwm", fireline_intensity_kwm, round(override_pts, 1)))

        if hotspot_close:
            override_pts = max(0.0, 72.0 - score)
            score = max(score, 72.0)
            factors.append(
                RiskFactor("firms_hotspot_within_3km", round(data.min_hotspot_distance_km or 0.0, 2), round(override_pts, 1))
            )

        if fire_gate_active and hotspot_close:
            score = max(score, 90.0)

        score = round(min(100.0, score), 1)
        return RiskPrediction(score=score, level=score_to_level(score), factors=factors, model=self.model_name)


class RulesV1RiskModel(RiskModel):
    """Explainable weighted rule-based fire danger model tuned for Nepal's terrain and seasons."""

    @property
    def model_name(self) -> str:
        return "rules-v1"

    def predict(self, data: RiskInput) -> RiskPrediction:
        month = data.month or datetime.now(timezone.utc).month

        temp_pts = max(0.0, min(25.0, (data.temperature_c - 15.0) * 1.0))
        hum_pts = max(0.0, min(25.0, (80.0 - data.humidity_pct) * (25.0 / 65.0)))
        wind_pts = max(0.0, min(15.0, data.wind_speed_ms * 1.0))
        rain_pts = max(0.0, min(12.0, data.days_since_rain * 1.2))
        soil_pts = max(0.0, min(8.0, (0.40 - data.soil_moisture) * (8.0 / 0.35)))
        slope_pts = max(0.0, min(8.0, data.slope_deg * 0.2))

        if month in (3, 4, 5):
            season_pts = 7.0
            season_label = "peak_pre_monsoon"
        elif month in (11, 12, 1, 2):
            season_pts = 3.0
            season_label = "dry_winter"
        else:
            season_pts = 0.0
            season_label = "monsoon_post"

        base_score = temp_pts + hum_pts + wind_pts + rain_pts + soil_pts + slope_pts + season_pts

        factors = [
            RiskFactor("temperature_c", round(data.temperature_c, 1), round(temp_pts, 1)),
            RiskFactor("humidity_pct", round(data.humidity_pct, 1), round(hum_pts, 1)),
            RiskFactor("wind_speed_ms", round(data.wind_speed_ms, 1), round(wind_pts, 1)),
            RiskFactor("days_since_rain", round(data.days_since_rain, 1), round(rain_pts, 1)),
            RiskFactor("soil_moisture", round(data.soil_moisture, 3), round(soil_pts, 1)),
            RiskFactor("slope_deg", round(data.slope_deg, 1), round(slope_pts, 1)),
            RiskFactor("season_factor", season_label, round(season_pts, 1)),
        ]

        if data.firms_hotspots_10km > 0:
            hotspot_pts = min(15.0, data.firms_hotspots_10km * 5.0)
            base_score += hotspot_pts
            factors.append(RiskFactor("firms_hotspots_10km", data.firms_hotspots_10km, round(hotspot_pts, 1)))

        score = max(0.0, min(100.0, base_score))

        hotspot_close = data.min_hotspot_distance_km is not None and data.min_hotspot_distance_km <= 3.0
        if data.confirmed_detection_15m or data.is_real_fire:
            override_pts = max(0.0, 75.0 - score)
            score = max(score, 75.0)
            factors.append(RiskFactor("confirmed_detection_override", True, round(override_pts, 1)))

        if hotspot_close:
            override_pts = max(0.0, 72.0 - score)
            score = max(score, 72.0)
            factors.append(
                RiskFactor("firms_hotspot_within_3km", round(data.min_hotspot_distance_km or 0.0, 2), round(override_pts, 1))
            )

        if (data.confirmed_detection_15m or data.is_real_fire) and hotspot_close:
            score = max(score, 90.0)

        score = round(min(100.0, score), 1)
        level = score_to_level(score)

        return RiskPrediction(score=score, level=level, factors=factors, model=self.model_name)


def get_risk_model() -> RiskModel:
    name = get_settings().RISK_MODEL.strip().lower()
    if name == "rules-v1":
        return RulesV1RiskModel()
    return CivilEngRiskModel()


def generate_risk_grid(
    min_lon: float,
    min_lat: float,
    max_lon: float,
    max_lat: float,
    sites: List[Any],
    hotspots: Optional[List[Dict[str, Any]]] = None,
    step_deg: float = 0.01,
    max_cells: int = 1200,
) -> Dict[str, Any]:
    """Generate a GeoJSON FeatureCollection of ~1 km grid cells with interpolated risk."""
    hotspots = hotspots or []
    lon_span = max(0.005, max_lon - min_lon)
    lat_span = max(0.005, max_lat - min_lat)

    est_cols = max(1, int(lon_span / step_deg))
    est_rows = max(1, int(lat_span / step_deg))
    if est_cols * est_rows > max_cells:
        scale = ((est_cols * est_rows) / max_cells) ** 0.5
        step_deg *= scale

    features: List[Dict[str, Any]] = []
    lat = min_lat
    while lat < max_lat:
        lon = min_lon
        while lon < max_lon:
            c_lat = lat + step_deg / 2.0
            c_lon = lon + step_deg / 2.0

            weight_sum = 0.0
            val_sum = 0.0
            for s in sites:
                d = max(0.5, haversine_km(c_lat, c_lon, s.lat, s.lon))
                if d <= 60.0:
                    w = 1.0 / (d * d)
                    weight_sum += w
                    val_sum += w * float(s.current_risk_score)

            cell_score = (val_sum / weight_sum) if weight_sum > 0 else 15.0

            for h in hotspots:
                hd = haversine_km(c_lat, c_lon, h["lat"], h["lon"])
                if hd <= 3.0:
                    cell_score = max(cell_score, 78.0)

            cell_score = round(min(100.0, cell_score), 1)
            features.append(
                {
                    "type": "Feature",
                    "geometry": {
                        "type": "Polygon",
                        "coordinates": [
                            [
                                [round(lon, 5), round(lat, 5)],
                                [round(lon + step_deg, 5), round(lat, 5)],
                                [round(lon + step_deg, 5), round(lat + step_deg, 5)],
                                [round(lon, 5), round(lat + step_deg, 5)],
                                [round(lon, 5), round(lat, 5)],
                            ]
                        ],
                    },
                    "properties": {
                        "score": cell_score,
                        "level": score_to_level(cell_score),
                    },
                }
            )
            lon += step_deg
        lat += step_deg

    return {
        "type": "FeatureCollection",
        "features": features,
        "properties": {"cell_step_deg": round(step_deg, 5), "cell_count": len(features)},
    }
