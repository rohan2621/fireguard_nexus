"""Arduino Uno USB Serial -> FireGuard Nexus HTTP Bridge (+ optional Phone IP Webcam poller).

Usage:
  python scripts/arduino_serial_bridge.py --port COM3
  python scripts/arduino_serial_bridge.py --auto
  python scripts/arduino_serial_bridge.py --auto --ipcam http://192.168.1.50:8080/shot.jpg
  python scripts/arduino_serial_bridge.py --simulate   # Test without Arduino connected
"""

import argparse
import json
import sys
import time
import httpx
import serial
import serial.tools.list_ports

API_BASE = "http://127.0.0.1:8000/api/v1"
DEVICE_KEY = "fireguard-device-key-2026"
SITE_ID = "site-chitwan-kasara"


def find_arduino_port() -> str:
    ports = list(serial.tools.list_ports.comports())
    for p in ports:
        desc = (p.description or "").lower()
        if any(k in desc for k in ("arduino", "ch340", "usb serial", "uno", "acm")):
            return p.device
    if ports:
        return ports[0].device
    raise RuntimeError("No serial COM ports found. Plug in Arduino Uno USB cable or use --simulate.")


def post_telemetry(client: httpx.Client, payload: dict) -> None:
    try:
        r = client.post(
            f"{API_BASE}/telemetry",
            headers={"X-Device-Key": DEVICE_KEY},
            json=payload,
            timeout=5.0,
        )
        print(f"[ARDUINO -> API] status={r.status_code} body={r.text}")
    except Exception as exc:
        print(f"[ARDUINO -> API ERROR] {exc}")


def poll_ip_camera(client: httpx.Client, ipcam_url: str) -> None:
    try:
        img_resp = client.get(ipcam_url, timeout=4.0)
        img_resp.raise_for_status()
        r = client.post(
            f"{API_BASE}/detect",
            data={"site_id": SITE_ID, "camera_id": "phone-ipcam"},
            files={"file": ("sat_frame.jpg", img_resp.content, "image/jpeg")},
            timeout=8.0,
        )
        print(f"[PHONE CAM -> API] status={r.status_code} body={r.text}")
    except Exception as exc:
        print(f"[PHONE CAM ERROR] {exc}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Bridge Arduino Uno USB Serial to FireGuard Nexus API")
    parser.add_argument("--port", help="Serial port (e.g. COM3 or /dev/ttyACM0)")
    parser.add_argument("--baud", type=int, default=9600)
    parser.add_argument("--auto", action="store_true", help="Auto-detect Arduino COM port")
    parser.add_argument("--ipcam", help="Optional Android IP Webcam snapshot URL (e.g. http://192.168.1.50:8080/shot.jpg)")
    parser.add_argument("--simulate", action="store_true", help="Send simulated Arduino readings without hardware")
    args = parser.parse_args()

    with httpx.Client() as client:
        if args.simulate:
            print("[BRIDGE] Running in --simulate mode. Press Ctrl+C to stop.")
            while True:
                payload = {
                    "device_id": "arduino-uno-exhibition",
                    "temperature_c": 27.5,
                    "humidity_pct": 52.0,
                    "wind_speed_ms": 3.4,
                    "smoke_raw": 140,
                }
                post_telemetry(client, payload)
                if args.ipcam:
                    poll_ip_camera(client, args.ipcam)
                time.sleep(2.0)

        port = args.port or find_arduino_port()
        print(f"[BRIDGE] Listening on {port} at {args.baud} baud -> {API_BASE}/telemetry")
        ser = serial.Serial(port, args.baud, timeout=2.0)
        last_cam = 0.0
        try:
            while True:
                line = ser.readline().decode("utf-8", errors="ignore").strip()
                if line.startswith("{") and line.endswith("}"):
                    try:
                        data = json.loads(line)
                        post_telemetry(client, data)
                    except json.JSONDecodeError:
                        print(f"[SERIAL SKIP] {line}")
                if args.ipcam and (time.time() - last_cam >= 2.5):
                    poll_ip_camera(client, args.ipcam)
                    last_cam = time.time()
        except KeyboardInterrupt:
            print("\n[BRIDGE] Stopped.")
        finally:
            ser.close()


if __name__ == "__main__":
    try:
        main()
    except Exception as err:
        print(f"Error: {err}", file=sys.stderr)
        sys.exit(1)
