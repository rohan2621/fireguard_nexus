"""In-process Arduino Uno USB Serial reader & COM port manager (uses pyserial).

Reads JSON lines emitted by `backend/arduino/fireguard_uno/fireguard_uno.ino`,
validates sensor fields (rejects NaN / out-of-range values gracefully), persists
real telemetry into the DB via `HttpIngestionAdapter` / repository, updates smoke
cache, and broadcasts WebSocket updates. Handles disconnect/unplug safely.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import json
import math
import threading
from typing import Any, Dict, List, Optional

import serial
import serial.tools.list_ports

from app.db.models import Device, RiskSnapshot, Telemetry
from app.db.repository import SQLAlchemyRepository
from app.db.session import AsyncSessionLocal
from app.logging_config import get_logger
from app.services.cache import get_cache
from app.services.risk import RiskInput, get_risk_model
from app.services.websocket import ws_manager

logger = get_logger(__name__)


def parse_arduino_json_line(raw_line: str) -> Optional[Dict[str, Any]]:
    """Parse and validate a single JSON line from Arduino serial.

    Returns sanitized dict or None when malformed / unparseable.
    Handles DHT read errors (`dht_ok=False` or null temp) without crashing.
    """
    line = (raw_line or "").strip()
    if not (line.startswith("{") and line.endswith("}")):
        return None
    try:
        data = json.loads(line)
    except json.JSONDecodeError:
        return None
    if not isinstance(data, dict):
        return None

    dht_ok = data.get("dht_ok", True)
    temp_raw = data.get("temperature_c")
    hum_raw = data.get("humidity_pct")
    smoke_val = data.get("smoke_raw")
    wind_val = data.get("wind_speed_ms", 0.0)

    temp_c: Optional[float] = None
    humidity_pct: Optional[float] = None
    if dht_ok and temp_raw is not None and hum_raw is not None:
        try:
            t_f = float(temp_raw)
            h_f = float(hum_raw)
            if math.isfinite(t_f) and math.isfinite(h_f) and -40.0 <= t_f <= 85.0 and 0.0 <= h_f <= 100.0:
                temp_c = round(t_f, 1)
                humidity_pct = round(h_f, 1)
        except (TypeError, ValueError):
            pass

    smoke_raw: Optional[int] = None
    if smoke_val is not None:
        try:
            s_i = int(round(float(smoke_val)))
            if 0 <= s_i <= 4095:
                smoke_raw = s_i
        except (TypeError, ValueError):
            pass

    if temp_c is None and smoke_raw is None:
        return None

    wind_ms = 0.0
    try:
        w_f = float(wind_val or 0.0)
        if math.isfinite(w_f) and 0.0 <= w_f <= 60.0:
            wind_ms = round(w_f, 1)
    except (TypeError, ValueError):
        pass

    return {
        "device_id": str(data.get("device_id") or "arduino-uno-exhibition")[:64],
        "dht_ok": temp_c is not None,
        "temperature_c": temp_c,
        "humidity_pct": humidity_pct,
        "smoke_raw": smoke_raw,
        "wind_speed_ms": wind_ms,
    }


class SerialBridgeManager:
    """Thread-safe USB Serial reader connecting Arduino Uno directly to FastAPI."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._thread: Optional[threading.Thread] = None
        self._stop_event = threading.Event()
        self._serial: Optional[serial.Serial] = None
        self._loop: Optional[asyncio.AbstractEventLoop] = None

        self.connected: bool = False
        self.port: Optional[str] = None
        self.baud: int = 9600
        self.packets_received: int = 0
        self.invalid_packets: int = 0
        self.last_packet_at: Optional[str] = None
        self.last_error: Optional[str] = None
        self.last_reading: Optional[Dict[str, Any]] = None

    def list_ports(self) -> List[Dict[str, str]]:
        """List physical serial COM ports detected by OS via pyserial."""
        result: List[Dict[str, str]] = []
        for p in serial.tools.list_ports.comports():
            desc = (p.description or "").strip()
            low = desc.lower()
            likely_arduino = any(k in low for k in ("arduino", "ch340", "usb serial", "uno", "acm", "cp210"))
            result.append(
                {
                    "port": p.device,
                    "description": desc or p.device,
                    "hwid": p.hwid or "",
                    "likely_arduino": "true" if likely_arduino else "false",
                }
            )
        return result

    def get_status(self) -> Dict[str, Any]:
        ports = self.list_ports()
        return {
            "connected": self.connected,
            "port": self.port,
            "baud": self.baud,
            "packets_received": self.packets_received,
            "invalid_packets": self.invalid_packets,
            "last_packet_at": self.last_packet_at,
            "last_error": self.last_error,
            "last_reading": self.last_reading,
            "available_ports": ports,
        }

    def connect(self, port: Optional[str] = None, baud: int = 9600, loop: Optional[asyncio.AbstractEventLoop] = None) -> Dict[str, Any]:
        with self._lock:
            self._close_locked()
            ports = self.list_ports()
            chosen = (port or "").strip()
            if not chosen:
                preferred = next((p for p in ports if p["likely_arduino"] == "true"), None) or (ports[0] if ports else None)
                if not preferred:
                    self.last_error = "No USB serial COM ports detected. Connect Arduino Uno USB cable."
                    raise RuntimeError(self.last_error)
                chosen = preferred["port"]

            try:
                ser = serial.Serial(chosen, baudrate=baud, timeout=1.5)
            except Exception as exc:
                self.last_error = f"Failed to open {chosen} at {baud} baud: {exc}"
                self.connected = False
                self.port = None
                raise RuntimeError(self.last_error)

            self._serial = ser
            self._loop = loop
            self.port = chosen
            self.baud = baud
            self.connected = True
            self.last_error = None
            self._stop_event.clear()

            self._thread = threading.Thread(target=self._reader_loop, name="arduino-serial-reader", daemon=True)
            self._thread.start()
            logger.info("Connected to Arduino USB serial", extra={"extra_data": {"port": chosen, "baud": baud}})
            return self.get_status()

    def disconnect(self) -> Dict[str, Any]:
        with self._lock:
            self._close_locked()
            logger.info("Disconnected Arduino USB serial")
            return self.get_status()

    def _close_locked(self) -> None:
        self._stop_event.set()
        if self._serial is not None:
            try:
                self._serial.close()
            except Exception:
                pass
            self._serial = None
        if self._thread is not None and self._thread.is_alive() and threading.current_thread() is not self._thread:
            self._thread.join(timeout=2.0)
        self._thread = None
        self.connected = False
        self.port = None

    def _reader_loop(self) -> None:
        while not self._stop_event.is_set():
            ser = self._serial
            if ser is None or not ser.is_open:
                break
            try:
                raw = ser.readline().decode("utf-8", errors="ignore").strip()
                if not raw:
                    continue
                parsed = parse_arduino_json_line(raw)
                if parsed is None:
                    self.invalid_packets += 1
                    continue
                self.packets_received += 1
                self.last_packet_at = datetime.now(timezone.utc).isoformat()
                self.last_reading = parsed
                self.last_error = None
                if self._loop is not None and self._loop.is_running():
                    fut = asyncio.run_coroutine_threadsafe(self._persist_reading(parsed), self._loop)
                    fut.add_done_callback(self._on_persist_done)
            except Exception as exc:
                if not self._stop_event.is_set():
                    self.last_error = f"Serial connection lost: {exc}"
                    logger.warning("Arduino serial read error", extra={"extra_data": {"error": str(exc)}})
                break
        self.connected = False
        if self._serial is not None:
            try:
                self._serial.close()
            except Exception:
                pass
            self._serial = None

    def _on_persist_done(self, fut: asyncio.Future) -> None:  # type: ignore[type-arg]
        try:
            exc = fut.exception()
        except Exception:
            return
        if exc is not None:
            self.last_error = f"Persist reading failed: {exc}"
            logger.error("Arduino telemetry persistence failed", extra={"extra_data": {"error": str(exc)}})

    async def _persist_reading(self, parsed: Dict[str, Any]) -> None:
        """Persist validated Arduino reading cleanly in DB + smoke cache + WebSocket."""
        now = datetime.now(timezone.utc)
        device_id = parsed["device_id"]
        site_id = "site-chitwan-kasara"

        async with AsyncSessionLocal() as session:
            repo = SQLAlchemyRepository(session)
            device: Optional[Device] = await repo.get_device(device_id)
            if device is not None:
                site_id = device.site_id
                device.last_seen_at = now
                await repo.update_device(device)

            if parsed.get("smoke_raw") is not None:
                await get_cache().set(
                    f"smoke:{site_id}",
                    {
                        "smoke_raw": int(parsed["smoke_raw"]),
                        "device_id": device_id,
                        "ts": now.isoformat(),
                    },
                    ttl_seconds=600,
                )

            if parsed.get("temperature_c") is not None and parsed.get("humidity_pct") is not None:
                site = await repo.get_site(site_id)
                if site is not None:
                    await repo.add_telemetry(
                        Telemetry(
                            site_id=site.id,
                            device_id=device_id,
                            ts=now,
                            source="sensor",
                            simulated=False,
                            temperature_c=float(parsed["temperature_c"]),
                            humidity_pct=float(parsed["humidity_pct"]),
                            wind_speed_ms=float(parsed["wind_speed_ms"]),
                            lat=site.lat,
                            lon=site.lon,
                        )
                    )
                    pred = get_risk_model().predict(
                        RiskInput(
                            temperature_c=float(parsed["temperature_c"]),
                            humidity_pct=float(parsed["humidity_pct"]),
                            wind_speed_ms=float(parsed["wind_speed_ms"]),
                            slope_deg=site.slope_deg,
                        )
                    )
                    site.current_risk_score = pred.score
                    site.current_risk_level = pred.level
                    site.current_source = "sensor"
                    await repo.update_site(site)
                    await repo.add_risk_snapshot(
                        RiskSnapshot(
                            site_id=site.id,
                            score=pred.score,
                            level=pred.level,
                            factors=[{"name": f.name, "value": f.value, "contribution": f.contribution} for f in pred.factors],
                            source="sensor",
                            model=pred.model,
                        )
                    )

        await ws_manager.broadcast(
            "telemetry",
            site_id,
            {
                "device_id": device_id,
                "temperature_c": parsed.get("temperature_c"),
                "humidity_pct": parsed.get("humidity_pct"),
                "smoke_raw": parsed.get("smoke_raw"),
                "wind_speed_ms": parsed.get("wind_speed_ms"),
                "source": "serial",
            },
        )


_serial_manager: Optional[SerialBridgeManager] = None


def get_serial_manager() -> SerialBridgeManager:
    global _serial_manager
    if _serial_manager is None:
        _serial_manager = SerialBridgeManager()
    return _serial_manager
