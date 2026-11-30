"""Local neural voice synthesis using Kokoro-82M ONNX (all voices from manhwa/models/voices.bin)."""

import os
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

from app.config import get_settings
from app.logging_config import get_logger

logger = get_logger(__name__)

DEFAULT_KOKORO_VOICES: List[Dict[str, str]] = [
    {"id": "af_sarah", "name": "Sarah (US Female)", "lang": "en-us"},
    {"id": "af_nicole", "name": "Nicole (US Female)", "lang": "en-us"},
    {"id": "af_bella", "name": "Bella (US Female)", "lang": "en-us"},
    {"id": "af_sky", "name": "Sky (US Female)", "lang": "en-us"},
    {"id": "am_adam", "name": "Adam (US Male)", "lang": "en-us"},
    {"id": "am_michael", "name": "Michael (US Male)", "lang": "en-us"},
    {"id": "am_george", "name": "George (US Male)", "lang": "en-us"},
    {"id": "bf_emma", "name": "Emma (UK Female)", "lang": "en-gb"},
    {"id": "bf_isabella", "name": "Isabella (UK Female)", "lang": "en-gb"},
    {"id": "bm_george", "name": "George (UK Male)", "lang": "en-gb"},
    {"id": "bm_lewis", "name": "Lewis (UK Male)", "lang": "en-gb"},
]

_kokoro_instance: Any = None


def _get_kokoro() -> Any:
    global _kokoro_instance
    if _kokoro_instance is not None:
        return _kokoro_instance

    settings = get_settings()
    model_path = Path(settings.KOKORO_MODEL_PATH)
    voices_path = Path(settings.KOKORO_VOICES_PATH)

    if not (model_path.exists() and voices_path.exists()):
        logger.warning(
            "Kokoro voice model files not found; skipping WAV synthesis",
            extra={"extra_data": {"model": str(model_path), "voices": str(voices_path)}},
        )
        return None

    try:
        from kokoro_onnx import Kokoro  # type: ignore

        _kokoro_instance = Kokoro(str(model_path), str(voices_path))
        logger.info("Loaded Kokoro-82M neural voice model", extra={"extra_data": {"voice": settings.KOKORO_VOICE_ID}})
        return _kokoro_instance
    except Exception as exc:
        logger.warning("Failed to initialize Kokoro-82M TTS", extra={"extra_data": {"error": str(exc)}})
        return None


def list_available_voices() -> Dict[str, Any]:
    settings = get_settings()
    kokoro = _get_kokoro()
    voices = list(DEFAULT_KOKORO_VOICES)
    if kokoro is not None and hasattr(kokoro, "get_voices"):
        try:
            known_ids = {v["id"] for v in voices}
            for vid in kokoro.get_voices():
                if vid not in known_ids:
                    voices.append({"id": vid, "name": vid, "lang": "en-us"})
        except Exception:
            pass
    return {
        "ready": kokoro is not None,
        "engine": "kokoro-82m-onnx",
        "model_path": settings.KOKORO_MODEL_PATH,
        "default_voice": settings.KOKORO_VOICE_ID,
        "voices": voices,
    }


def synthesize_to_file(
    text: str,
    dest_path: Path,
    voice_id: Optional[str] = None,
    speed: float = 1.02,
) -> Optional[str]:
    kokoro = _get_kokoro()
    if kokoro is None:
        return None

    settings = get_settings()
    chosen_voice = (voice_id or settings.KOKORO_VOICE_ID).strip()
    os.makedirs(dest_path.parent, exist_ok=True)
    lang = "en-gb" if chosen_voice.startswith("b") else "en-us"

    try:
        import soundfile as sf  # type: ignore

        samples, sample_rate = kokoro.create(text, voice=chosen_voice, speed=max(0.6, min(1.5, speed)), lang=lang)
        sf.write(str(dest_path), samples, sample_rate)
        logger.info("Synthesized Kokoro emergency call audio", extra={"extra_data": {"path": str(dest_path), "voice": chosen_voice}})
        return str(dest_path)
    except Exception as exc:
        logger.warning("Kokoro synthesis failed", extra={"extra_data": {"error": str(exc), "voice": chosen_voice}})
        return None


def synthesize_call_audio(alert_id: int, script: str, voice_id: Optional[str] = None, speed: float = 1.02) -> Optional[str]:
    """Synthesize an emergency voice call WAV file for an Alert row."""
    settings = get_settings()
    out_path = Path(settings.CALL_AUDIO_DIR) / f"call_{alert_id}.wav"
    return synthesize_to_file(script, out_path, voice_id=voice_id, speed=speed)


def synthesize_preview_bytes(script: str, voice_id: Optional[str] = None, speed: float = 1.02) -> Optional[bytes]:
    """Synthesize temporary preview WAV bytes for the Call Bar voice selector."""
    settings = get_settings()
    tmp_path = Path(settings.CALL_AUDIO_DIR) / f"preview_{uuid.uuid4().hex[:8]}.wav"
    res = synthesize_to_file(script, tmp_path, voice_id=voice_id, speed=speed)
    if not res or not tmp_path.exists():
        return None
    data = tmp_path.read_bytes()
    try:
        tmp_path.unlink(missing_ok=True)
    except Exception:
        pass
    return data
