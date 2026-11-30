"""Explainable forest-fire risk engine (0-100) behind RiskModel interface."""

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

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
    model: str = "rules-v1"


class RiskModel(ABC):
    """Interface for fire risk prediction models (rules-v1 now, LightGBM/XGBoost later)."""

    @property
    @abstractmethod
    def model_name(self) -> str: ...

    @abstractmethod
    def predict(self, data: RiskInput) -> RiskPrediction: ...


class RulesV1RiskModel(RiskModel):
    """Explainable weighted rule-based fire danger model tuned for Nepal's terrain and seasons."""

    @property
    def model_name(self) -> str:
        return "rules-v1"

    def predict(self, data: RiskInput) -> RiskPrediction:
        month = data.month or datetime.now(timezone.utc).month

        # 1. Temperature (0 - 25 pts): 15C -> 0, 40C+ -> 25
        temp_pts = max(0.0, min(25.0, (data.temperature_c - 15.0) * 1.0))

        # 2. Relative humidity (0 - 25 pts): 80% -> 0, 15% -> 25
        hum_pts = max(0.0, min(25.0, (80.0 - data.humidity_pct) * (25.0 / 65.0)))

        # 3. Wind speed (0 - 15 pts): 0 m/s -> 0, 15+ m/s -> 15
        wind_pts = max(0.0, min(15.0, data.wind_speed_ms * 1.0))

        # 4. Dryness / days since meaningful rain >=2mm (0 - 12 pts)
        rain_pts = max(0.0, min(12.0, data.days_since_rain * 1.2))

        # 5. Soil moisture (0 - 8 pts): 0.40+ -> 0, 0.05 -> 8
        soil_pts = max(0.0, min(8.0, (0.40 - data.soil_moisture) * (8.0 / 0.35)))

        # 6. Slope (0 - 8 pts): 0 deg -> 0, 40+ deg -> 8 (upslope pre-heating)
        slope_pts = max(0.0, min(8.0, data.slope_deg * 0.2))

        # 7. Nepal fire season factor (0 - 7 pts): peak Mar-May (7), dry bump Nov-Feb (3), monsoon Jun-Oct (0)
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

        # Nearby FIRMS hotspot within 10 km adds contextual boost
        if data.firms_hotspots_10km > 0:
            hotspot_pts = min(15.0, data.firms_hotspots_10km * 5.0)
            base_score += hotspot_pts
            factors.append(RiskFactor("firms_hotspots_10km", data.firms_hotspots_10km, round(hotspot_pts, 1)))

        score = max(0.0, min(100.0, base_score))

        # Evidence overrides: real evidence beats weather formulas
        hotspot_close = data.min_hotspot_distance_km is not None and data.min_hotspot_distance_km <= 3.0
        if data.confirmed_detection_15m:
            override_pts = max(0.0, 75.0 - score)
            score = max(score, 75.0)
            factors.append(RiskFactor("confirmed_detection_override", True, round(override_pts, 1)))

        if hotspot_close:
            override_pts = max(0.0, 72.0 - score)
            score = max(score, 72.0)
            factors.append(
                RiskFactor("firms_hotspot_within_3km", round(data.min_hotspot_distance_km or 0.0, 2), round(override_pts, 1))
            )

        if data.confirmed_detection_15m and hotspot_close:
            score = max(score, 90.0)

        score = round(min(100.0, score), 1)
        level = score_to_level(score)

        return RiskPrediction(score=score, level=level, factors=factors, model=self.model_name)


def get_risk_model() -> RiskModel:
    return RulesV1RiskModel()


def generate_risk_grid(
    min_lon: float,
    min_lat: float,
    max_lon: float,
    max_lat: float,
    sites: List[Any],
    hotspots: Optional[List[Dict[str, Any]]] = None,
    step_deg: float = 0.01,  # ~1.1 km at Nepal latitudes
    max_cells: int = 1200,
) -> Dict[str, Any]:
    """Generate a GeoJSON FeatureCollection of ~1 km grid cells with interpolated risk."""
    hotspots = hotspots or []
    lon_span = max(0.005, max_lon - min_lon)
    lat_span = max(0.005, max_lat - min_lat)

    # Adapt step size if bbox is huge so we never exceed max_cells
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

            # Inverse-distance weighted risk from sites
            weight_sum = 0.0
            val_sum = 0.0
            for s in sites:
                d = max(0.5, haversine_km(c_lat, c_lon, s.lat, s.lon))
                if d <= 60.0:
                    w = 1.0 / (d * d)
                    weight_sum += w
                    val_sum += w * float(s.current_risk_score)

            cell_score = (val_sum / weight_sum) if weight_sum > 0 else 15.0

            # Boost cell if a FIRMS hotspot is nearby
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
