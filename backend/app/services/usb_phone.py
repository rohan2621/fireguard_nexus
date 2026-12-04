"""Demo-mode USB Android Phone bridge via ADB (Camera + GSM Voice Call).

Uses real `adb` CLI commands against a USB-connected Android phone (no fake data).
Strictly intended for DEMO_MODE exhibition operation:
1. Camera bridge: runs `adb reverse tcp:8000 tcp:8000` so the phone's browser accesses
   `/satellite-cam` over USB (`http://localhost:8000/satellite-cam`), unlocking rear camera
   `getUserMedia` without Wi-Fi or HTTPS. Also forwards TCP 8080 for IP Webcam apps.
2. GSM Voice Call: runs `adb shell am start -n com.android.server.telecom/.components.UserCallActivity`
   (direct Telecom component, bypassing app chooser dialogs like Viber/Zoom) to place a real
   cellular voice call using the connected phone's SIM card, then checks Telecom call state.
"""

from __future__ import annotations

import asyncio
import os
import re
import shlex
import shutil
import subprocess
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

from app.config import get_settings
from app.logging_config import get_logger
from app.services.notifications import DeliveryResult

logger = get_logger(__name__)

_TELECOM_CALL_COMPONENT = "com.android.server.telecom/.components.UserCallActivity"


@dataclass
class DemoUsbAutoCallState:
    enabled: bool = False
    phone_number: str = ""
    cooldown_sec: int = 60
    last_called_at: float = 0.0
    last_result: Optional[str] = None


_demo_auto_call = DemoUsbAutoCallState()


def find_adb_path() -> Optional[str]:
    """Locate `adb.exe` / `adb` from settings, PATH, or standard Windows install locations."""
    configured = (get_settings().ADB_PATH or "").strip()
    if configured and Path(configured).exists():
        return configured

    which_adb = shutil.which("adb")
    if which_adb:
        return which_adb

    local_app_data = os.environ.get("LOCALAPPDATA", "")
    candidates: List[Path] = []
    if local_app_data:
        candidates.extend(
            [
                Path(local_app_data) / "Microsoft" / "WinGet" / "Links" / "adb.exe",
                Path(local_app_data) / "Android" / "Sdk" / "platform-tools" / "adb.exe",
            ]
        )
        winget_pkgs = Path(local_app_data) / "Microsoft" / "WinGet" / "Packages"
        if winget_pkgs.exists():
            for p in winget_pkgs.glob("Google.PlatformTools*/platform-tools/adb.exe"):
                candidates.append(p)

    candidates.extend([Path("C:/platform-tools/adb.exe"), Path("C:/adb/adb.exe")])

    for c in candidates:
        if c.exists():
            return str(c)
    return None


def _run_adb_sync(
    adb_bin: str,
    args: List[str],
    serial: Optional[str] = None,
    timeout: float = 8.0,
) -> Tuple[int, str, str]:
    cmd = [adb_bin]
    if serial:
        cmd.extend(["-s", serial])
    cmd.extend(args)
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    return proc.returncode, (proc.stdout or "").strip(), (proc.stderr or "").strip()


async def _run_adb(
    adb_bin: str,
    args: List[str],
    serial: Optional[str] = None,
    timeout: float = 8.0,
) -> Tuple[int, str, str]:
    return await asyncio.to_thread(_run_adb_sync, adb_bin, args, serial, timeout)


def _parse_adb_devices(output: str) -> List[Dict[str, str]]:
    devices: List[Dict[str, str]] = []
    for line in output.splitlines():
        line = line.strip()
        if not line or line.startswith("List of devices") or line.startswith("*"):
            continue
        parts = line.split()
        if len(parts) < 2:
            continue
        serial, state = parts[0], parts[1]
        model, device_name = "", ""
        for token in parts[2:]:
            if token.startswith("model:"):
                model = token.split(":", 1)[1].replace("_", " ")
            elif token.startswith("device:"):
                device_name = token.split(":", 1)[1]
        devices.append(
            {
                "serial": serial,
                "state": state,
                "model": model or "Android Phone",
                "device_name": device_name,
            }
        )
    return devices


def clean_phone_number(raw: str) -> str:
    """Normalize phone numbers; convert 10-digit Nepal mobile numbers (96/97/98...) to +977 E.164."""
    stripped = (raw or "").strip()
    if not stripped:
        return ""
    has_plus = stripped.startswith("+")
    digits = re.sub(r"\D", "", stripped)
    if len(digits) < 7:
        return ""
    if not has_plus:
        if len(digits) == 10 and digits.startswith(("96", "97", "98")):
            return f"+977{digits}"
        if len(digits) == 11 and digits.startswith(("096", "097", "098")):
            return f"+977{digits[1:]}"
        if len(digits) == 13 and digits.startswith("977"):
            return f"+{digits}"
        return digits
    return f"+{digits}"


async def _get_battery_and_carrier(adb_bin: str, serial: str) -> Tuple[Optional[int], Optional[str]]:
    async def fetch_battery() -> Optional[int]:
        try:
            rc, out, _ = await _run_adb(adb_bin, ["shell", "dumpsys", "battery"], serial=serial, timeout=5.0)
            if rc == 0:
                m = re.search(r"^\s*level:\s*(\d+)", out, re.MULTILINE)
                if m:
                    return int(m.group(1))
        except Exception:
            pass
        return None

    async def fetch_carrier() -> Optional[str]:
        try:
            rc, out, _ = await _run_adb(adb_bin, ["shell", "getprop", "gsm.operator.alpha"], serial=serial, timeout=4.0)
            if rc == 0 and out.strip():
                return out.strip().strip(",") or None
        except Exception:
            pass
        return None

    return await asyncio.gather(fetch_battery(), fetch_carrier())


async def _get_reverse_ports(adb_bin: str, serial: str) -> List[str]:
    try:
        rc, out, _ = await _run_adb(adb_bin, ["reverse", "--list"], serial=serial, timeout=4.0)
        if rc != 0 or not out:
            return []
        ports: List[str] = []
        for line in out.splitlines():
            m = re.search(r"tcp:\d+", line)
            if m:
                ports.append(m.group(0))
        return sorted(set(ports))
    except Exception:
        return []


def _extract_call_blocks(telecom_dump: str) -> List[Tuple[str, str]]:
    """Return list of (CallTC@N id, text block) from `dumpsys telecom`."""
    matches = list(re.finditer(r"(CallTC@\d+)\b", telecom_dump or ""))
    blocks: List[Tuple[str, str]] = []
    for idx, m in enumerate(matches):
        start = m.start()
        end = matches[idx + 1].start() if idx + 1 < len(matches) else len(telecom_dump)
        blocks.append((m.group(1), telecom_dump[start:end]))
    return blocks


async def _snapshot_telecom_call_ids(adb_bin: str, serial: str) -> Set[str]:
    try:
        rc, out, _ = await _run_adb(adb_bin, ["shell", "dumpsys", "telecom"], serial=serial, timeout=5.0)
        if rc == 0:
            return {cid for cid, _ in _extract_call_blocks(out)}
    except Exception:
        pass
    return set()


async def _inspect_new_telecom_call(adb_bin: str, serial: str, prev_ids: Set[str]) -> Optional[str]:
    """Wait briefly after dialing and return carrier DisconnectCause if the call immediately errored."""
    try:
        await asyncio.sleep(2.2)
        rc, out, _ = await _run_adb(adb_bin, ["shell", "dumpsys", "telecom"], serial=serial, timeout=5.0)
        if rc != 0 or not out:
            return None
        blocks = _extract_call_blocks(out)
        new_blocks = [(cid, blk) for cid, blk in blocks if cid not in prev_ids]
        target = new_blocks[-1][1] if new_blocks else (blocks[-1][1] if blocks else "")
        if "SET_DISCONNECTED" in target and "Code: (ERROR)" in target:
            reason_m = re.search(r"Reason:\s*\(([^)]+)\)", target)
            ims_m = re.search(r"ImsReasonInfo\s*::\s*(\{[^}]+\})", target)
            reason = reason_m.group(1) if reason_m else "ERROR"
            ims = f" {ims_m.group(1)}" if ims_m else ""
            return f"Carrier/IMS dropped call immediately ({reason}{ims})"
    except Exception:
        pass
    return None


async def _has_telecom_call_component(adb_bin: str, serial: str, tel_uri: str) -> bool:
    try:
        rc, out, _ = await _run_adb(
            adb_bin,
            [
                "shell",
                "cmd",
                "package",
                "resolve-activity",
                "-n",
                _TELECOM_CALL_COMPONENT,
                "-a",
                "android.intent.action.CALL",
                "-d",
                tel_uri,
            ],
            serial=serial,
            timeout=4.0,
        )
        return rc == 0 and "UserCallActivity" in out
    except Exception:
        return False


async def get_usb_phone_status() -> Dict[str, Any]:
    """Return real status of the USB-connected Android phone (no mock/fake data)."""
    adb_bin = find_adb_path()
    auto_cfg = get_demo_auto_call_config()
    base_err = {
        "adb_installed": bool(adb_bin),
        "adb_path": adb_bin,
        "connected": False,
        "serial": None,
        "model": None,
        "device_name": None,
        "battery_level": None,
        "carrier": None,
        "reverse_ports": [],
        "camera_bridge_ready": False,
        "phone_camera_url": "http://localhost:8000/satellite-cam",
        "auto_call": auto_cfg,
    }
    if not adb_bin:
        return {
            **base_err,
            "state": "adb_missing",
            "hint": "ADB executable not found on this PC. Install Google.PlatformTools or set ADB_PATH.",
        }

    try:
        rc, out, err = await _run_adb(adb_bin, ["devices", "-l"], timeout=6.0)
    except Exception as exc:
        return {**base_err, "state": "adb_error", "hint": f"Failed to run ADB: {exc}"}

    if rc != 0 and not out:
        return {**base_err, "state": "adb_error", "hint": err or "ADB returned an error"}

    devices = _parse_adb_devices(out)
    active = next((d for d in devices if d["state"] == "device"), None)
    if active:
        serial = active["serial"]
        (battery_level, carrier), reverse_ports = await asyncio.gather(
            _get_battery_and_carrier(adb_bin, serial),
            _get_reverse_ports(adb_bin, serial),
        )
        bridge_ready = "tcp:8000" in reverse_ports
        return {
            "adb_installed": True,
            "adb_path": adb_bin,
            "connected": True,
            "state": "connected",
            "serial": serial,
            "model": active["model"],
            "device_name": active["device_name"] or None,
            "battery_level": battery_level,
            "carrier": carrier,
            "reverse_ports": reverse_ports,
            "camera_bridge_ready": bridge_ready,
            "phone_camera_url": "http://localhost:8000/satellite-cam",
            "auto_call": auto_cfg,
            "hint": (
                "USB phone ready. Tap 'Connect USB Camera & Open on Phone' or dial directly."
                if not bridge_ready
                else "USB Camera Bridge active (tcp:8000) & direct SIM calling ready."
            ),
        }

    unauth = next((d for d in devices if d["state"] == "unauthorized"), None)
    if unauth:
        return {
            **base_err,
            "state": "unauthorized",
            "serial": unauth["serial"],
            "hint": "Phone detected via USB, but unauthorized. Unlock your phone and tap 'Allow USB debugging'.",
        }

    offline = next((d for d in devices if d["state"] == "offline"), None)
    if offline:
        return {
            **base_err,
            "state": "offline",
            "hint": "Phone shows offline on ADB. Unplug and reconnect USB cable.",
        }

    return {
        **base_err,
        "state": "disconnected",
        "hint": "Plug your Android phone into USB and turn on Developer Options → USB Debugging.",
    }


async def setup_usb_camera_bridge(
    site_id: str = "site-chitwan-kasara",
    open_on_phone: bool = True,
    ip_webcam_port: int = 8080,
) -> Dict[str, Any]:
    """Expose Laptop port 8000 to the USB-connected phone via `adb reverse` and launch `/satellite-cam`."""
    status = await get_usb_phone_status()
    if not status["connected"] or not status["serial"] or not status["adb_path"]:
        raise RuntimeError(status["hint"])

    adb_bin = str(status["adb_path"])
    serial = str(status["serial"])

    rc, out, err = await _run_adb(adb_bin, ["reverse", "tcp:8000", "tcp:8000"], serial=serial, timeout=6.0)
    if rc != 0:
        raise RuntimeError(f"adb reverse tcp:8000 failed: {err or out}")

    await _run_adb(adb_bin, ["reverse", "tcp:5173", "tcp:5173"], serial=serial, timeout=4.0)
    await _run_adb(
        adb_bin,
        ["forward", f"tcp:{ip_webcam_port}", f"tcp:{ip_webcam_port}"],
        serial=serial,
        timeout=4.0,
    )

    cam_url = f"http://localhost:8000/satellite-cam?site_id={site_id}"
    opened_on_phone = False
    open_detail = ""
    if open_on_phone:
        # Prefer Google Chrome so `http://localhost:8000` is treated as a Secure Context for getUserMedia
        rc_open, out_open, err_open = await _run_adb(
            adb_bin,
            [
                "shell",
                "am",
                "start",
                "-a",
                "android.intent.action.VIEW",
                "-p",
                "com.android.chrome",
                "-d",
                cam_url,
            ],
            serial=serial,
            timeout=6.0,
        )
        combined = f"{out_open} {err_open}".strip()
        opened_on_phone = rc_open == 0 and "error:" not in combined.lower()
        if not opened_on_phone:
            rc_open, out_open, err_open = await _run_adb(
                adb_bin,
                ["shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", cam_url],
                serial=serial,
                timeout=6.0,
            )
            combined = f"{out_open} {err_open}".strip()
            opened_on_phone = rc_open == 0 and "error:" not in combined.lower()
        open_detail = combined

    reverse_ports = await _get_reverse_ports(adb_bin, serial)
    return {
        "ok": True,
        "serial": serial,
        "model": status["model"],
        "phone_camera_url": cam_url,
        "ip_webcam_local_url": f"http://127.0.0.1:{ip_webcam_port}/shot.jpg",
        "reverse_ports": reverse_ports,
        "opened_on_phone": opened_on_phone,
        "detail": (
            f"USB camera tunnel active on {status['model']}. Opened {cam_url} on phone."
            if opened_on_phone
            else f"USB camera tunnel active (tcp:8000). Open {cam_url} in phone Chrome. {open_detail}".strip()
        ),
    }


async def place_usb_phone_call(to_number: str, script: str = "") -> DeliveryResult:
    """Place a real cellular GSM call via Android Telecom component (no app-chooser popup)."""
    clean_number = clean_phone_number(to_number)
    if not clean_number:
        return DeliveryResult(
            status="failed",
            provider="android_usb",
            detail="Invalid phone number — enter at least 7 digits (e.g. 98XXXXXXXX or +97798XXXXXXXX)",
        )

    status = await get_usb_phone_status()
    if not status["connected"] or not status["serial"] or not status["adb_path"]:
        return DeliveryResult(status="failed", provider="android_usb", detail=status["hint"])

    adb_bin = str(status["adb_path"])
    serial = str(status["serial"])
    model = status["model"] or "Android Phone"
    carrier = status.get("carrier") or "SIM"
    tel_uri = f"tel:{clean_number}"

    try:
        prev_call_ids = await _snapshot_telecom_call_ids(adb_bin, serial)
        use_direct_telecom = await _has_telecom_call_component(adb_bin, serial, tel_uri)

        cmd_args = ["shell", "am", "start"]
        if use_direct_telecom:
            cmd_args.extend(["-n", _TELECOM_CALL_COMPONENT])
        cmd_args.extend(["-a", "android.intent.action.CALL", "-d", tel_uri])

        rc, out, err = await _run_adb(adb_bin, cmd_args, serial=serial, timeout=8.0)
        combined = f"{out} {err}".strip()
        low = combined.lower()

        if rc == 0 and "securityexception" not in low and "permission denial" not in low and "error:" not in low:
            # Verify whether the carrier/IMS network actually accepted the call or immediately rejected it
            immediate_err = await _inspect_new_telecom_call(adb_bin, serial, prev_call_ids)
            if immediate_err:
                logger.warning(
                    "Android USB call immediately disconnected by carrier",
                    extra={"extra_data": {"serial": serial, "to": clean_number, "reason": immediate_err}},
                )
                return DeliveryResult(
                    status="failed",
                    provider="android_usb",
                    detail=f"{immediate_err} while dialing {clean_number} on {carrier}. Check SIM balance/VoLTE or test another number.",
                )

            logger.info(
                "Android USB call initiated",
                extra={"extra_data": {"serial": serial, "model": model, "to": clean_number}},
            )
            return DeliveryResult(
                status="sent",
                provider="android_usb",
                detail=f"USB Phone ({model}) dialing {clean_number} directly via {carrier}",
            )

        # Fallback if a specific OEM ROM blocks direct ACTION_CALL from shell
        rc_dial, out_dial, err_dial = await _run_adb(
            adb_bin,
            ["shell", "am", "start", "-a", "android.intent.action.DIAL", "-d", tel_uri],
            serial=serial,
            timeout=8.0,
        )
        dial_combined = f"{out_dial} {err_dial}".strip()
        if rc_dial == 0 and "error:" not in dial_combined.lower():
            return DeliveryResult(
                status="sent",
                provider="android_usb",
                detail=f"Opened dialer on {model} for {clean_number} (ROM blocked auto-dial: {combined[:120]})",
            )

        return DeliveryResult(
            status="failed",
            provider="android_usb",
            detail=combined[:240] or dial_combined[:240] or "ADB call intent failed",
        )
    except Exception as exc:
        logger.error("Android USB call error", extra={"extra_data": {"to": clean_number, "error": str(exc)}})
        return DeliveryResult(status="failed", provider="android_usb", detail=str(exc))


def get_demo_auto_call_config() -> Dict[str, Any]:
    return {
        "enabled": _demo_auto_call.enabled,
        "phone_number": _demo_auto_call.phone_number,
        "cooldown_sec": _demo_auto_call.cooldown_sec,
        "last_result": _demo_auto_call.last_result,
    }


def set_demo_auto_call_config(enabled: bool, phone_number: str, cooldown_sec: int = 60) -> Dict[str, Any]:
    clean = clean_phone_number(phone_number) if phone_number.strip() else ""
    if enabled and not clean:
        raise ValueError("Enter a valid phone number (at least 7 digits) to enable Demo USB auto-call.")
    _demo_auto_call.enabled = bool(enabled)
    _demo_auto_call.phone_number = clean or phone_number.strip()
    _demo_auto_call.cooldown_sec = max(15, min(600, int(cooldown_sec)))
    return get_demo_auto_call_config()


async def maybe_auto_call_usb_for_demo(site_id: str, script: str) -> Optional[DeliveryResult]:
    """Demo-only hook: if DEMO_MODE and Demo USB auto-call is enabled, place real USB call once per cooldown."""
    if not get_settings().DEMO_MODE:
        return None
    if not _demo_auto_call.enabled or not _demo_auto_call.phone_number:
        return None

    now = time.monotonic()
    if now - _demo_auto_call.last_called_at < _demo_auto_call.cooldown_sec:
        return None

    res = await place_usb_phone_call(_demo_auto_call.phone_number, script)
    if res.status == "sent":
        _demo_auto_call.last_called_at = now
    _demo_auto_call.last_result = f"{res.status}: {res.detail}"
    logger.info(
        "Demo USB auto-call triggered",
        extra={"extra_data": {"site_id": site_id, "status": res.status, "detail": res.detail}},
    )
    return res


async def _find_sms_send_coords(adb_bin: str, serial: str) -> Optional[Tuple[int, int]]:
    """Locate unambiguous Send button bounds in the active Android SMS compose screen."""
    rc, _, _ = await _run_adb(
        adb_bin,
        ["shell", "uiautomator", "dump", "/data/local/tmp/fg_sms.xml"],
        serial=serial,
        timeout=5.0,
    )
    if rc != 0:
        return None
    rc_xml, xml_out, _ = await _run_adb(
        adb_bin,
        ["shell", "cat", "/data/local/tmp/fg_sms.xml"],
        serial=serial,
        timeout=4.0,
    )
    if rc_xml != 0 or "<node" not in xml_out:
        return None
    for m in re.finditer(r"<node\b([^>]+)>", xml_out):
        attrs = m.group(1)
        if 'clickable="true"' not in attrs and 'enabled="true"' not in attrs:
            continue
        rid = re.search(r'resource-id="([^"]*)"', attrs)
        desc = re.search(r'content-desc="([^"]*)"', attrs)
        txt = re.search(r'text="([^"]*)"', attrs)
        rid_v = (rid.group(1) if rid else "").lower()
        desc_v = (desc.group(1) if desc else "").strip().lower()
        txt_v = (txt.group(1) if txt else "").strip().lower()
        is_send_id = any(k in rid_v for k in ("send_message_button", "send_btn", "compose_send"))
        is_send_label = desc_v in ("send", "send sms", "send message") or txt_v in ("send", "send sms")
        if is_send_id or is_send_label:
            bm = re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', attrs)
            if bm:
                x1, y1, x2, y2 = (int(bm.group(1)), int(bm.group(2)), int(bm.group(3)), int(bm.group(4)))
                return ((x1 + x2) // 2, (y1 + y2) // 2)
    return None


async def send_usb_phone_sms(to_number: str, message: str, auto_tap_send: bool = True) -> DeliveryResult:
    """Demo-only: compose concise SMS and dispatch via USB-connected Android phone's SIM card."""
    clean_number = clean_phone_number(to_number)
    if not clean_number:
        return DeliveryResult(status="failed", provider="android_usb_sms", detail="Invalid phone number")

    status = await get_usb_phone_status()
    if not status["connected"] or not status["serial"] or not status["adb_path"]:
        return DeliveryResult(status="failed", provider="android_usb_sms", detail=status["hint"])

    adb_bin = str(status["adb_path"])
    serial = str(status["serial"])
    model = status["model"] or "Android Phone"
    carrier = status.get("carrier") or "SIM"
    safe_msg = " ".join(message.split())[:158]

    try:
        rc, out, err = await _run_adb(
            adb_bin,
            [
                "shell",
                "am",
                "start",
                "-a",
                "android.intent.action.SENDTO",
                "-d",
                shlex.quote(f"smsto:{clean_number}"),
                "--es",
                "sms_body",
                shlex.quote(safe_msg),
            ],
            serial=serial,
            timeout=6.0,
        )
        combined = f"{out} {err}".strip()
        if rc == 0 and "error:" not in combined.lower():
            tapped = False
            if auto_tap_send:
                await asyncio.sleep(1.1)
                coords = await _find_sms_send_coords(adb_bin, serial)
                if coords is not None:
                    rc_tap, _, _ = await _run_adb(
                        adb_bin,
                        ["shell", "input", "tap", str(coords[0]), str(coords[1])],
                        serial=serial,
                        timeout=4.0,
                    )
                    tapped = rc_tap == 0
            return DeliveryResult(
                status="sent",
                provider="android_usb_sms",
                detail=(
                    f"USB Phone ({model}) sent SIM SMS via {carrier} to {clean_number}."
                    if tapped
                    else f"Opened short SIM SMS on {model} ({carrier}) to {clean_number} — tap Send on phone."
                ),
            )
        return DeliveryResult(status="failed", provider="android_usb_sms", detail=combined[:200] or "SMS intent failed")
    except Exception as exc:
        return DeliveryResult(status="failed", provider="android_usb_sms", detail=str(exc))
