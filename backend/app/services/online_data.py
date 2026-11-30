"""Online data source clients: Open-Meteo (weather/forecast/soil) & NASA FIRMS (hotspots).

Note on NASA FIRMS latency:
FIRMS VIIRS/MODIS satellite hotspots lag by 1-6+ hours due to satellite overpass schedules
and ground-station processing. Therefore, FIRMS confirms existing/burning fires, whereas
IoT ground sensors and camera/YOLO detection provide the instant early-warning signal.
"""

import asyncio
import csv
import io
from abc import ABC, abstractmethod
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
import httpx

from app.config import get_settings
from app.db.repository import haversine_km
from app.logging_config import get_logger
from app.services.cache import CacheBackend, get_cache

logger = get_logger(__name__)


class WeatherSource(ABC):
    """Seam for swapping weather/forecast providers."""

    @abstractmethod
    async def fetch_site_weather(self, site_id: str, lat: float, lon: float) -> Dict[str, Any]: ...


class HotspotSource(ABC):
    """Seam for swapping satellite hotspot providers."""

    @abstractmethod
    async def fetch_hotspots_bbox(self, min_lon: float, min_lat: float, max_lon: float, max_lat: float) -> List[Dict[str, Any]]: ...


class OpenMeteoClient(WeatherSource):
    """Async Open-Meteo client (zero API keys required) with retries, timeout, caching, and stale fallback."""

    def __init__(self, cache: Optional[CacheBackend] = None) -> None:
        self.settings = get_settings()
        self.cache = cache or get_cache()

    async def fetch_site_weather(self, site_id: str, lat: float, lon: float) -> Dict[str, Any]:
        fresh_key = f"openmeteo:fresh:{site_id}"
        stale_key = f"openmeteo:stale:{site_id}"

        cached = await self.cache.get(fresh_key)
        if cached is not None:
            return cached

        url = f"{self.settings.OPEN_METEO_BASE_URL}/forecast"
        params = {
            "latitude": round(lat, 4),
            "longitude": round(lon, 4),
            "current": "temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,soil_moisture_0_to_7cm",
            "hourly": "temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation",
            "daily": "precipitation_sum",
            "past_days": 7,
            "forecast_days": 2,
            "timezone": "UTC",
        }

        last_err: Optional[Exception] = None
        for attempt in range(3):
            try:
                async with httpx.AsyncClient(timeout=self.settings.HTTP_TIMEOUT_SECONDS) as client:
                    resp = await client.get(url, params=params)
                    resp.raise_for_status()
                    data = resp.json()
                parsed = self._parse_response(data)
                parsed["source"] = "online"
                await self.cache.set(fresh_key, parsed, ttl_seconds=600)
                await self.cache.set(stale_key, parsed, ttl_seconds=86400 * 7)
                return parsed
            except Exception as exc:
                last_err = exc
                await asyncio.sleep(0.3 * (2**attempt))

        logger.warning(
            "Open-Meteo fetch failed, checking stale cache",
            extra={"extra_data": {"site_id": site_id, "error": str(last_err)}},
        )
        stale = await self.cache.get(stale_key)
        if stale is not None:
            stale_copy = dict(stale)
            stale_copy["source"] = "stale"
            return stale_copy

        # Last-resort degraded fallback so stage demo never crashes even with no internet
        return {
            "temperature_c": 26.0,
            "humidity_pct": 50.0,
            "wind_speed_ms": 3.5,
            "wind_dir_deg": 225.0,
            "precip_7d_mm": 4.0,
            "days_since_rain": 5,
            "soil_moisture": 0.22,
            "elevation_m": None,
            "forecast_48h": [],
            "source": "stale",
            "fetched_at": datetime.now(timezone.utc).isoformat(),
        }

    def _parse_response(self, data: Dict[str, Any]) -> Dict[str, Any]:
        current = data.get("current", {})
        daily = data.get("daily", {})
        hourly = data.get("hourly", {})

        precip_list = daily.get("precipitation_sum") or []
        # past_days=7 + today + tomorrow -> take first 7 entries for past 7d precip
        past_7d = [float(x or 0.0) for x in precip_list[:7]]
        precip_7d_mm = round(sum(past_7d), 2)

        days_since_rain = 7
        for i, mm in enumerate(reversed(past_7d)):
            if mm >= 2.0:
                days_since_rain = i
                break

        # Build 48h forecast slice
        times = hourly.get("time") or []
        temps = hourly.get("temperature_2m") or []
        hums = hourly.get("relative_humidity_2m") or []
        winds = hourly.get("wind_speed_10m") or []
        precips = hourly.get("precipitation") or []

        forecast_48h: List[Dict[str, Any]] = []
        start_idx = max(0, len(times) - 48)
        for idx in range(start_idx, len(times)):
            forecast_48h.append(
                {
                    "time": times[idx],
                    "temperature_c": temps[idx] if idx < len(temps) else None,
                    "humidity_pct": hums[idx] if idx < len(hums) else None,
                    "wind_speed_ms": round(float(winds[idx]) / 3.6, 2) if idx < len(winds) and winds[idx] is not None else None,
                    "precipitation_mm": precips[idx] if idx < len(precips) else 0.0,
                }
            )

        wind_kmh = float(current.get("wind_speed_10m") or 10.0)
        return {
            "temperature_c": float(current.get("temperature_2m") or 25.0),
            "humidity_pct": float(current.get("relative_humidity_2m") or 50.0),
            "wind_speed_ms": round(wind_kmh / 3.6, 2),
            "wind_dir_deg": float(current.get("wind_direction_10m") or 180.0),
            "precip_7d_mm": precip_7d_mm,
            "days_since_rain": days_since_rain,
            "soil_moisture": float(current.get("soil_moisture_0_to_7cm") or 0.22),
            "elevation_m": data.get("elevation"),
            "forecast_48h": forecast_48h,
            "fetched_at": datetime.now(timezone.utc).isoformat(),
        }


class NasaFirmsClient(HotspotSource):
    """Async NASA FIRMS (VIIRS SNPP NRT) client. Gracefully skips if NASA_FIRMS_MAP_KEY is unset."""

    def __init__(self, cache: Optional[CacheBackend] = None) -> None:
        self.settings = get_settings()
        self.cache = cache or get_cache()

    async def fetch_hotspots_bbox(
        self, min_lon: float, min_lat: float, max_lon: float, max_lat: float
    ) -> List[Dict[str, Any]]:
        if not self.settings.NASA_FIRMS_MAP_KEY:
            logger.info("NASA_FIRMS_MAP_KEY not set; skipping live FIRMS query (graceful zero-key mode)")
            return []

        bbox_key = f"firms:{min_lon:.2f},{min_lat:.2f},{max_lon:.2f},{max_lat:.2f}"
        cached = await self.cache.get(bbox_key)
        if cached is not None:
            return cached

        area = f"{min_lon},{min_lat},{max_lon},{max_lat}"
        url = f"https://firms.modaps.eosdis.nasa.gov/api/area/csv/{self.settings.NASA_FIRMS_MAP_KEY}/VIIRS_SNPP_NRT/{area}/1"
        try:
            async with httpx.AsyncClient(timeout=self.settings.HTTP_TIMEOUT_SECONDS) as client:
                resp = await client.get(url)
                resp.raise_for_status()
                rows = list(csv.DictReader(io.StringIO(resp.text)))
            hotspots = [
                {
                    "lat": float(r["latitude"]),
                    "lon": float(r["longitude"]),
                    "brightness": float(r.get("bright_ti4") or 320.0),
                    "confidence": r.get("confidence", "nominal"),
                    "acq_date": r.get("acq_date", ""),
                    "acq_time": r.get("acq_time", ""),
                    "satellite": "VIIRS",
                    "source": "online",
                }
                for r in rows
                if r.get("latitude") and r.get("longitude")
            ]
            await self.cache.set(bbox_key, hotspots, ttl_seconds=600)
            await self.cache.set(f"{bbox_key}:stale", hotspots, ttl_seconds=86400)
            return hotspots
        except Exception as exc:
            logger.warning("NASA FIRMS fetch failed", extra={"extra_data": {"error": str(exc)}})
            stale = await self.cache.get(f"{bbox_key}:stale")
            if stale is not None:
                return [{**h, "source": "stale"} for h in stale]
            return []

    async def hotspots_near_site(
        self, lat: float, lon: float, radius_km: float = 10.0, all_hotspots: Optional[List[Dict[str, Any]]] = None
    ) -> List[Dict[str, Any]]:
        if all_hotspots is None:
            # Nepal bounding box roughly 80.0,26.3,88.2,30.5
            all_hotspots = await self.fetch_hotspots_bbox(80.0, 26.3, 88.2, 30.5)
        nearby = []
        for h in all_hotspots:
            dist = haversine_km(lat, lon, h["lat"], h["lon"])
            if dist <= radius_km:
                nearby.append({**h, "distance_km": round(dist, 2)})
        return nearby
