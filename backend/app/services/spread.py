"""Simplified wind-elongated ellipse fire spread simulation (30, 60, 120 min).

NOTE: This is a simplified geometric spread model for rapid emergency visualization
and exhibition demonstration, NOT a research-grade Rothermel / FARSITE / WRF-Fire simulator.
"""

import math
from typing import Any, Dict, List

from app.db.models import Authority, Site
from app.db.repository import haversine_km


def _destination_point(lat: float, lon: float, bearing_deg: float, distance_km: float) -> List[float]:
    """Return [lon, lat] at bearing_deg and distance_km from origin."""
    r = 6371.0
    brng = math.radians(bearing_deg)
    lat1 = math.radians(lat)
    lon1 = math.radians(lon)
    d_r = distance_km / r

    lat2 = math.asin(math.sin(lat1) * math.cos(d_r) + math.cos(lat1) * math.sin(d_r) * math.cos(brng))
    lon2 = lon1 + math.atan2(
        math.sin(brng) * math.sin(d_r) * math.cos(lat1),
        math.cos(d_r) - math.sin(lat1) * math.sin(lat2),
    )
    return [round(math.degrees(lon2), 5), round(math.degrees(lat2), 5)]


def _format_npr(amount: float) -> str:
    if amount >= 10_000_000:
        return f"NPR {amount / 10_000_000:.2f} Cr"
    if amount >= 100_000:
        return f"NPR {amount / 100_000:.2f} Lakh"
    return f"NPR {round(amount):,}"


def estimate_fire_economic_loss(
    area_hectares_60m: float,
    area_hectares_120m: float,
    slope_deg: float = 10.0,
    risk_score: float = 75.0,
) -> Dict[str, Any]:
    """Estimate economic & ecological waste (NPR / USD) from projected fire spread area."""
    timber_rate = 280_000.0
    ecology_rate = 220_000.0
    suppression_base = 85_000.0
    suppression_per_ha = 45_000.0
    npr_per_usd = 134.0

    severity = max(0.75, min(1.5, 0.75 + (risk_score / 100.0) * 0.5 + (slope_deg / 60.0) * 0.25))

    def _calc_for_ha(ha: float) -> Dict[str, Any]:
        eff_ha = max(0.5, ha)
        timber = round(eff_ha * timber_rate * severity)
        ecology = round(eff_ha * ecology_rate * severity)
        suppression = round(suppression_base + eff_ha * suppression_per_ha * severity)
        total_npr = timber + ecology + suppression
        total_usd = round(total_npr / npr_per_usd)
        return {
            "hectares": round(eff_ha, 1),
            "timber_loss_npr": timber,
            "ecology_loss_npr": ecology,
            "suppression_cost_npr": suppression,
            "total_npr": total_npr,
            "total_usd": total_usd,
            "formatted_npr": _format_npr(total_npr),
        }

    h60 = _calc_for_ha(area_hectares_60m)
    h120 = _calc_for_ha(area_hectares_120m)
    return {
        "currency": "NPR",
        "fx_npr_per_usd": npr_per_usd,
        "severity_multiplier": round(severity, 2),
        "horizon_60m": h60,
        "horizon_120m": h120,
        "methodology": (
            "Estimated from projected burn area (ha) × Nepal forest timber (NPR 2.8L/ha), "
            "biodiversity/carbon restoration (NPR 2.2L/ha), and firefighting response cost."
        ),
    }


def estimate_brigade_dispatch(
    area_hectares_60m: float,
    head_ros_kmh: float,
    slope_deg: float,
) -> Dict[str, Any]:
    """Estimate fire brigades, firefighters, and water tankers required from fire size & spread rate."""
    base_units = max(1, math.ceil(max(1.0, area_hectares_60m) / 14.0))
    speed_bonus = 1 if head_ros_kmh >= 1.4 else 0
    slope_bonus = 1 if slope_deg >= 18.0 else 0
    brigades = min(18, base_units + speed_bonus + slope_bonus)
    firefighters = brigades * 6
    water_tankers = max(1, math.ceil(brigades / 2))
    priority = "CRITICAL" if brigades >= 5 else ("HIGH" if brigades >= 3 else "MODERATE")
    return {
        "fire_brigades_needed": brigades,
        "firefighters_needed": firefighters,
        "water_tankers_needed": water_tankers,
        "priority": priority,
        "basis": f"Based on {area_hectares_60m} ha 60m burn projection, {head_ros_kmh} km/h spread, {slope_deg:.0f}° slope.",
    }


def simulate_fire_spread(
    lat: float,
    lon: float,
    wind_speed_ms: float,
    wind_dir_deg: float,
    humidity_pct: float,
    slope_deg: float,
    sites: List[Site],
    authorities: List[Authority],
    risk_score: float = 75.0,
) -> Dict[str, Any]:
    # Simplified rate of spread (km/h): increases with wind and slope, decreases with humidity
    dryness = max(0.3, (100.0 - humidity_pct) / 60.0)
    slope_factor = 1.0 + min(1.5, slope_deg / 30.0)
    head_ros_kmh = max(0.4, (0.5 + wind_speed_ms * 0.35) * dryness * slope_factor)
    flank_ros_kmh = head_ros_kmh * 0.35
    back_ros_kmh = head_ros_kmh * 0.15

    # Wind direction is where wind blows FROM; fire spreads downwind (+180 deg)
    spread_bearing = (wind_dir_deg + 180.0) % 360.0

    features: List[Dict[str, Any]] = []
    horizon_stats: Dict[int, Dict[str, float]] = {}
    max_radius_km = 0.0

    for minutes in (30, 60, 120):
        hours = minutes / 60.0
        a_head = head_ros_kmh * hours
        a_back = back_ros_kmh * hours
        b_flank = flank_ros_kmh * hours
        max_radius_km = max(max_radius_km, a_head)

        # Center shifted downwind by (a_head - a_back)/2
        shift_km = (a_head - a_back) / 2.0
        semi_major = (a_head + a_back) / 2.0
        semi_minor = b_flank
        area_km2 = round(math.pi * semi_major * semi_minor, 3)
        area_hectares = round(area_km2 * 100.0, 1)
        horizon_stats[minutes] = {
            "head_km": round(a_head, 2),
            "area_km2": area_km2,
            "area_hectares": area_hectares,
        }

        center_lon, center_lat = _destination_point(lat, lon, spread_bearing, shift_km)

        ring: List[List[float]] = []
        steps = 36
        for i in range(steps + 1):
            theta = (2.0 * math.pi * i) / steps
            # Local ellipse coordinates rotated by spread_bearing
            x_local = semi_major * math.cos(theta)
            y_local = semi_minor * math.sin(theta)
            dist = math.hypot(x_local, y_local)
            angle = (spread_bearing + math.degrees(math.atan2(y_local, x_local))) % 360.0
            ring.append(_destination_point(center_lat, center_lon, angle, dist))

        features.append(
            {
                "type": "Feature",
                "geometry": {"type": "Polygon", "coordinates": [ring]},
                "properties": {
                    "minutes": minutes,
                    "head_distance_km": round(a_head, 2),
                    "area_km2": area_km2,
                    "area_hectares": area_hectares,
                    "spread_bearing_deg": round(spread_bearing, 1),
                    "model": "simplified-wind-ellipse-v1",
                },
            }
        )

    # Identify sites/settlements and authorities within max_radius_km + 2 km buffer
    check_radius = max_radius_km + 2.0
    sites_at_risk = []
    for s in sites:
        d = haversine_km(lat, lon, s.lat, s.lon)
        if d <= check_radius:
            sites_at_risk.append({"id": s.id, "name": s.name, "district": s.district, "distance_km": round(d, 2)})

    authorities_at_risk = []
    for a in authorities:
        d = haversine_km(lat, lon, a.lat, a.lon)
        if d <= max(check_radius, 15.0):
            authorities_at_risk.append(
                {"id": a.id, "name": a.name, "type": a.type, "phone": a.phone, "distance_km": round(d, 2)}
            )
    authorities_at_risk.sort(key=lambda x: x["distance_km"])

    econ = estimate_fire_economic_loss(
        area_hectares_60m=horizon_stats[60]["area_hectares"],
        area_hectares_120m=horizon_stats[120]["area_hectares"],
        slope_deg=slope_deg,
        risk_score=risk_score,
    )
    brigade = estimate_brigade_dispatch(
        area_hectares_60m=horizon_stats[60]["area_hectares"],
        head_ros_kmh=round(head_ros_kmh, 2),
        slope_deg=slope_deg,
    )

    return {
        "disclaimer": "Simplified wind-elongated ellipse model for rapid emergency visualization; not a research-grade fire physics simulator.",
        "origin": {"lat": lat, "lon": lon},
        "polygons": {"type": "FeatureCollection", "features": features},
        "sites_at_risk": sites_at_risk,
        "authorities_nearby": authorities_at_risk[:5],
        "spread_summary": {
            "head_ros_kmh": round(head_ros_kmh, 2),
            "spread_bearing_deg": round(spread_bearing, 1),
            "horizons": {str(k): v for k, v in horizon_stats.items()},
            "economic_impact": econ,
            "brigade_dispatch": brigade,
        },
    }
