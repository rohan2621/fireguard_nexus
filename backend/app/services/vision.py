"""Vision fire/smoke detection behind Detector interface (YOLOv8, free Roboflow/Gemini APIs, + honest mock fallback)."""

from datetime import datetime, timezone
import base64
import io
import json
import os
import time
import uuid
from abc import ABC, abstractmethod
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional
import httpx
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from app.config import get_settings
from app.logging_config import get_logger

logger = get_logger(__name__)


@dataclass
class DetectionBox:
    label: str
    confidence: float
    x1: float
    y1: float
    x2: float
    y2: float


@dataclass
class DetectionOutput:
    boxes: List[DetectionBox]
    max_confidence: float
    mock: bool
    confirmed: bool
    consecutive_hits: int
    annotated_image_path: str
    provider: str = "local"
    is_real_fire: bool = False
    is_real_model: bool = False
    prediction: str = "NO_FIRE"
    image_width: int = 480
    image_height: int = 360


class Detector(ABC):
    """Seam for swapping YOLOv8 weights, Roboflow/Gemini free APIs, or RTSP camera workers."""

    @abstractmethod
    def load(self) -> None: ...

    @abstractmethod
    def detect(self, image_bytes: bytes, site_id: Optional[str] = None, camera_id: str = "cam-default") -> DetectionOutput: ...


class YoloDetector(Detector):
    """Supports local YOLOv8, Roboflow free Hosted API, Gemini Vision free API, or honest mock mode."""

    def __init__(self) -> None:
        self.settings = get_settings()
        self._model: Any = None
        self._mock_mode: bool = True
        self._model_status: str = "MODEL_OFFLINE"
        self.processing_enabled: bool = True
        self.frames_processed: int = 0
        self.last_inference_ms: Optional[float] = None
        self.last_processed_at: Optional[str] = None
        self.last_error: Optional[str] = None
        self._consecutive_counts: Dict[str, int] = defaultdict(int)
        self._miss_counts: Dict[str, int] = defaultdict(int)
        self._ema_conf: Dict[str, float] = defaultdict(float)

    def get_status(self) -> Dict[str, Any]:
        return {
            "model_loaded": not self._mock_mode,
            "model_status": "DEMO_CV_FALLBACK" if self._mock_mode else self._model_status,
            "provider": (
                "mock_flame_cv"
                if self._mock_mode
                else ("yolov8" if self._model is not None else self.settings.VISION_PROVIDER)
            ),
            "weights_path": self.settings.YOLO_WEIGHTS_PATH,
            "processing_enabled": self.processing_enabled,
            "frames_processed": self.frames_processed,
            "last_inference_ms": self.last_inference_ms,
            "last_processed_at": self.last_processed_at,
            "last_error": self.last_error,
        }

    def set_processing_enabled(self, enabled: bool) -> Dict[str, Any]:
        self.processing_enabled = bool(enabled)
        return self.get_status()

    def load(self) -> None:
        os.makedirs(self.settings.ANNOTATED_IMAGE_DIR, exist_ok=True)
        provider = self.settings.VISION_PROVIDER.strip().lower()
        if provider == "roboflow" and self.settings.ROBOFLOW_API_KEY:
            self._mock_mode = False
            self._model_status = "ROBOFLOW_ONLINE"
            logger.info("Vision configured to use Roboflow Hosted Inference API", extra={"extra_data": {"model": self.settings.ROBOFLOW_MODEL_ID}})
            return
        if provider == "gemini" and self.settings.GEMINI_API_KEY:
            self._mock_mode = False
            self._model_status = "GEMINI_ONLINE"
            logger.info("Vision configured to use Gemini Vision API (gemini-2.5-flash)")
            return

        weights = Path(self.settings.YOLO_WEIGHTS_PATH)
        if not weights.exists():
            logger.warning(
                "YOLO fire weights not found; vision endpoint running in honest mock mode",
                extra={"extra_data": {"weights_path": str(weights)}},
            )
            self._mock_mode = True
            self._model_status = "MODEL_OFFLINE"
            self.last_error = f"Weights file not found at {weights}"
            return
        try:
            from ultralytics import YOLO  # type: ignore

            self._model = YOLO(str(weights))
            self._mock_mode = False
            self._model_status = "YOLOV8_ONLINE"
            self.last_error = None
            logger.info("Loaded YOLOv8 fire detection weights", extra={"extra_data": {"weights_path": str(weights)}})
        except Exception as exc:
            logger.warning(
                "Failed to load ultralytics YOLO; falling back to mock mode",
                extra={"extra_data": {"error": str(exc)}},
            )
            self._mock_mode = True
            self._model_status = "MODEL_OFFLINE"
            self.last_error = str(exc)

    def reset_streak(self, site_id: Optional[str], camera_id: str = "cam-default") -> None:
        key = f"{site_id or 'global'}:{camera_id}"
        self._consecutive_counts[key] = 0
        self._miss_counts[key] = 0
        self._ema_conf[key] = 0.0

    def _detect_roboflow(self, image_bytes: bytes) -> Optional[List[DetectionBox]]:
        try:
            url = f"https://detect.roboflow.com/{self.settings.ROBOFLOW_MODEL_ID}"
            b64 = base64.b64encode(image_bytes).decode("ascii")
            with httpx.Client(timeout=8.0) as client:
                resp = client.post(
                    url,
                    params={"api_key": self.settings.ROBOFLOW_API_KEY},
                    content=b64,
                    headers={"Content-Type": "application/x-www-form-urlencoded"},
                )
                resp.raise_for_status()
                preds = resp.json().get("predictions", [])
            boxes: List[DetectionBox] = []
            for p in preds:
                cx, cy, bw, bh = float(p["x"]), float(p["y"]), float(p["width"]), float(p["height"])
                boxes.append(
                    DetectionBox(
                        label=str(p.get("class", "fire")),
                        confidence=round(float(p.get("confidence", 0.0)), 3),
                        x1=round(cx - bw / 2, 1),
                        y1=round(cy - bh / 2, 1),
                        x2=round(cx + bw / 2, 1),
                        y2=round(cy + bh / 2, 1),
                    )
                )
            return boxes
        except Exception as exc:
            logger.warning("Roboflow API call failed; falling back to local mock", extra={"extra_data": {"error": str(exc)}})
            return None

    def _detect_gemini(self, image_bytes: bytes, w: int, h: int) -> Optional[List[DetectionBox]]:
        try:
            url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
            b64 = base64.b64encode(image_bytes).decode("ascii")
            payload = {
                "contents": [
                    {
                        "parts": [
                            {
                                "text": (
                                    "You are a forest-fire vision detector (also detects candle/matchstick flames on a miniature forest model). "
                                    'Reply strictly in JSON: {"fire_detected": true|false, "confidence": 0.0..1.0, "label": "fire"|"smoke"|"none"}.'
                                )
                            },
                            {"inline_data": {"mime_type": "image/jpeg", "data": b64}},
                        ]
                    }
                ],
                "generationConfig": {"responseMimeType": "application/json"},
            }
            with httpx.Client(timeout=10.0) as client:
                resp = client.post(url, params={"key": self.settings.GEMINI_API_KEY}, json=payload)
                resp.raise_for_status()
                text = resp.json()["candidates"][0]["content"]["parts"][0]["text"]
            parsed = json.loads(text)
            conf = float(parsed.get("confidence", 0.0))
            if parsed.get("fire_detected"):
                return [
                    DetectionBox(
                        label=str(parsed.get("label", "fire")),
                        confidence=round(conf, 3),
                        x1=round(w * 0.2, 1),
                        y1=round(h * 0.2, 1),
                        x2=round(w * 0.8, 1),
                        y2=round(h * 0.8, 1),
                    )
                ]
            return []
        except Exception as exc:
            logger.warning("Gemini Vision API failed; falling back to local mock", extra={"extra_data": {"error": str(exc)}})
            return None

    def detect(
        self, image_bytes: bytes, site_id: Optional[str] = None, camera_id: str = "cam-default"
    ) -> DetectionOutput:
        t0 = time.perf_counter()
        img = Image.open(io.BytesIO(image_bytes)).convert("RGB")
        w, h = img.size
        provider = self.settings.VISION_PROVIDER.strip().lower()
        used_mock = self._mock_mode
        used_provider = "local"

        boxes: List[DetectionBox] = []
        if provider == "roboflow" and self.settings.ROBOFLOW_API_KEY:
            rf_boxes = self._detect_roboflow(image_bytes)
            if rf_boxes is not None:
                boxes = rf_boxes
                used_mock = False
                used_provider = "roboflow"
        elif provider == "gemini" and self.settings.GEMINI_API_KEY:
            gm_boxes = self._detect_gemini(image_bytes, w, h)
            if gm_boxes is not None:
                boxes = gm_boxes
                used_mock = False
                used_provider = "gemini"
        elif not self._mock_mode and self._model is not None:
            try:
                results = self._model.predict(img, conf=0.25, imgsz=480, verbose=False)
                for r in results:
                    for b in r.boxes:
                        conf = float(b.conf[0])
                        cls_id = int(b.cls[0])
                        label = str(r.names.get(cls_id, "fire"))
                        x1, y1, x2, y2 = [float(v) for v in b.xyxy[0].tolist()]
                        boxes.append(DetectionBox(label=label, confidence=round(conf, 3), x1=x1, y1=y1, x2=x2, y2=y2))
                used_mock = False
                used_provider = "yolov8"
                self.last_error = None
            except Exception as exc:
                self.last_error = f"YOLOv8 inference error: {exc}"
                logger.warning("YOLOv8 inference failed; falling back cleanly", extra={"extra_data": {"error": str(exc)}})
                used_mock = True

        if used_mock:
            used_provider = "mock_flame_cv"
            # Flame detector: finds luminous flame cores (bright orange/yellow/white fire pixels)
            arr = np.asarray(img, dtype=np.float32)
            r_ch, g_ch, b_ch = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]
            lum = 0.299 * r_ch + 0.587 * g_ch + 0.114 * b_ch
            vivid_orange = (r_ch > 185) & (r_ch > g_ch * 1.15) & (b_ch < 130) & ((r_ch - b_ch) > 70)
            hot_core = (r_ch > 235) & (g_ch > 185) & (b_ch < 165) & (lum > 190)
            flame_mask = vivid_orange | hot_core
            ratio = float(np.mean(flame_mask))
            contrast = float(np.percentile(lum, 99) - np.percentile(lum, 50))
            if ratio > 0.004 and (contrast > 25.0 or ratio > 0.15):
                ys, xs = np.where(flame_mask)
                x1, y1 = float(np.min(xs)), float(np.min(ys))
                x2, y2 = float(np.max(xs)), float(np.max(ys))
                conf = round(min(0.96, max(0.63, 0.58 + ratio * 3.0)), 3)
                boxes.append(DetectionBox(label="fire_mock", confidence=conf, x1=x1, y1=y1, x2=x2, y2=y2))
            else:
                boxes.append(
                    DetectionBox(
                        label="no_fire_mock",
                        confidence=round(min(0.45, 0.12 + ratio * 8.0), 3),
                        x1=round(w * 0.25, 1),
                        y1=round(h * 0.25, 1),
                        x2=round(w * 0.75, 1),
                        y2=round(h * 0.75, 1),
                    )
                )

        raw_conf = max((b.confidence for b in boxes), default=0.0)
        key = f"{site_id or 'global'}:{camera_id}"
        prev_ema = self._ema_conf[key]
        ema = raw_conf if prev_ema == 0.0 else (0.60 * raw_conf + 0.40 * prev_ema)
        self._ema_conf[key] = ema

        thresh = self.settings.VISION_CONFIDENCE_THRESHOLD
        req_hits = self.settings.VISION_CONSECUTIVE_FRAMES

        # --- Hit / miss accounting with hysteresis ---
        # - Positive raw frame clears threshold: increment streak & clear miss counter
        # - Minor single-frame dip (raw >= 0.25 while EMA stays >= thresh): hold streak
        # - Clear non-fire frames: increment miss counter, wipe streak only after 3 misses
        if raw_conf >= thresh:
            self._miss_counts[key] = 0
            self._consecutive_counts[key] = min(10, self._consecutive_counts[key] + 1)
        elif raw_conf >= 0.25 and ema >= thresh:
            pass
        else:
            self._miss_counts[key] += 1
            if self._miss_counts[key] >= 3:
                self._consecutive_counts[key] = 0
                self._ema_conf[key] = 0.0

        hits = self._consecutive_counts[key]
        confirmed = hits >= req_hits

        # Reported confidence: once confirmed, show the max of raw and EMA for stability
        max_conf = round(max(raw_conf, ema) if confirmed else raw_conf, 3)

        # is_real_fire: true if confirmed OR current raw frame exceeds threshold
        is_real_fire = confirmed or (raw_conf >= thresh)
        is_real_model = not used_mock
        prediction = "REAL_FIRE" if confirmed else ("SUSPECTED_FIRE" if raw_conf >= thresh else "NO_FIRE")

        # Annotate image with high-contrast bounding box, corner brackets, highlight fill, and badge pill
        rgba = img.convert("RGBA")
        overlay = Image.new("RGBA", rgba.size, (0, 0, 0, 0))
        ov_draw = ImageDraw.Draw(overlay)
        try:
            font = ImageFont.load_default(size=14)
        except TypeError:
            font = ImageFont.load_default()

        for box in boxes:
            is_hot = confirmed or box.confidence >= thresh
            color = (255, 59, 48) if confirmed else ((255, 165, 0) if box.confidence >= thresh else (34, 197, 94))
            if is_hot:
                ov_draw.rectangle([box.x1, box.y1, box.x2, box.y2], fill=(*color, 45))

        rgba = Image.alpha_composite(rgba, overlay)
        img = rgba.convert("RGB")
        draw = ImageDraw.Draw(img)

        for box in boxes:
            color = (255, 59, 48) if confirmed else ((255, 165, 0) if box.confidence >= thresh else (34, 197, 94))
            draw.rectangle([box.x1, box.y1, box.x2, box.y2], outline=color, width=4)

            # Corner brackets for clear visual focus
            bw = max(8.0, min(22.0, (box.x2 - box.x1) * 0.22))
            bh = max(8.0, min(22.0, (box.y2 - box.y1) * 0.22))
            for cx, cy, dx, dy in (
                (box.x1, box.y1, 1, 1),
                (box.x2, box.y1, -1, 1),
                (box.x1, box.y2, 1, -1),
                (box.x2, box.y2, -1, -1),
            ):
                draw.line([(cx, cy), (cx + dx * bw, cy)], fill=(255, 255, 255), width=4)
                draw.line([(cx, cy), (cx, cy + dy * bh)], fill=(255, 255, 255), width=4)

            tag = f"{box.label.upper()} {box.confidence * 100:.0f}%" + (" [MOCK]" if used_mock else f" [{used_provider}]")
            ty = max(4.0, box.y1 - 22.0)
            tb = draw.textbbox((box.x1 + 4, ty + 2), tag, font=font)
            draw.rectangle([box.x1, ty, tb[2] + 6, tb[3] + 4], fill=color)
            draw.text((box.x1 + 4, ty + 2), tag, fill=(255, 255, 255), font=font)

        os.makedirs(self.settings.ANNOTATED_IMAGE_DIR, exist_ok=True)
        out_name = f"det_{uuid.uuid4().hex[:10]}.jpg"
        out_path = str(Path(self.settings.ANNOTATED_IMAGE_DIR) / out_name)
        img.save(out_path, format="JPEG")

        # Keep annotated image cache bounded to newest 120 frames
        try:
            files = sorted(Path(self.settings.ANNOTATED_IMAGE_DIR).glob("det_*.jpg"), key=lambda p: p.stat().st_mtime)
            for stale_file in files[:-120]:
                stale_file.unlink(missing_ok=True)
        except Exception:
            pass

        self.frames_processed += 1
        self.last_inference_ms = round((time.perf_counter() - t0) * 1000.0, 1)
        self.last_processed_at = datetime.now(timezone.utc).isoformat()

        return DetectionOutput(
            boxes=boxes,
            max_confidence=round(max_conf, 3),
            mock=used_mock,
            confirmed=confirmed,
            consecutive_hits=hits,
            annotated_image_path=out_path,
            provider=used_provider,
            is_real_fire=is_real_fire,
            is_real_model=is_real_model,
            prediction=prediction,
            image_width=w,
            image_height=h,
        )


_detector: Optional[YoloDetector] = None


def get_detector() -> YoloDetector:
    global _detector
    if _detector is None:
        _detector = YoloDetector()
    return _detector
