"""Vision fire/smoke detection behind Detector interface (YOLOv8, free Roboflow/Gemini APIs, + honest mock fallback)."""

import base64
import io
import json
import os
import uuid
from abc import ABC, abstractmethod
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional
import httpx
import numpy as np
from PIL import Image, ImageDraw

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
        self._consecutive_counts: Dict[str, int] = defaultdict(int)

    def load(self) -> None:
        os.makedirs(self.settings.ANNOTATED_IMAGE_DIR, exist_ok=True)
        provider = self.settings.VISION_PROVIDER.strip().lower()
        if provider == "roboflow" and self.settings.ROBOFLOW_API_KEY:
            self._mock_mode = False
            logger.info("Vision configured to use Roboflow Hosted Inference API", extra={"extra_data": {"model": self.settings.ROBOFLOW_MODEL_ID}})
            return
        if provider == "gemini" and self.settings.GEMINI_API_KEY:
            self._mock_mode = False
            logger.info("Vision configured to use Gemini Vision API (gemini-2.5-flash)")
            return

        weights = Path(self.settings.YOLO_WEIGHTS_PATH)
        if not weights.exists():
            logger.warning(
                "YOLO fire weights not found; vision endpoint running in honest mock mode",
                extra={"extra_data": {"weights_path": str(weights)}},
            )
            self._mock_mode = True
            return
        try:
            from ultralytics import YOLO  # type: ignore

            self._model = YOLO(str(weights))
            self._mock_mode = False
            logger.info("Loaded YOLOv8 fire detection weights", extra={"extra_data": {"weights_path": str(weights)}})
        except Exception as exc:
            logger.warning(
                "Failed to load ultralytics YOLO; falling back to mock mode",
                extra={"extra_data": {"error": str(exc)}},
            )
            self._mock_mode = True

    def reset_streak(self, site_id: Optional[str], camera_id: str = "cam-default") -> None:
        key = f"{site_id or 'global'}:{camera_id}"
        self._consecutive_counts[key] = 0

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
            results = self._model.predict(img, verbose=False)
            for r in results:
                for b in r.boxes:
                    conf = float(b.conf[0])
                    cls_id = int(b.cls[0])
                    label = str(r.names.get(cls_id, "fire"))
                    x1, y1, x2, y2 = [float(v) for v in b.xyxy[0].tolist()]
                    boxes.append(DetectionBox(label=label, confidence=round(conf, 3), x1=x1, y1=y1, x2=x2, y2=y2))
            used_mock = False
            used_provider = "yolov8"

        if used_mock:
            used_provider = "mock_flame_cv"
            # Candle/matchstick flame detector: finds bright yellow/orange flame pixels
            arr = np.asarray(img, dtype=np.float32)
            r_ch, g_ch, b_ch = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]
            flame_mask = ((r_ch > 180) & (r_ch > g_ch * 1.12) & (b_ch < 140)) | (
                (r_ch > 235) & (g_ch > 200) & (b_ch < 170)
            )
            ratio = float(np.mean(flame_mask))
            if ratio > 0.002:
                ys, xs = np.where(flame_mask)
                x1, y1 = float(np.min(xs)), float(np.min(ys))
                x2, y2 = float(np.max(xs)), float(np.max(ys))
                conf = round(min(0.95, max(0.62, 0.58 + ratio * 3.0)), 3)
                boxes.append(DetectionBox(label="fire_mock", confidence=conf, x1=x1, y1=y1, x2=x2, y2=y2))
            else:
                boxes.append(
                    DetectionBox(
                        label="no_fire_mock",
                        confidence=round(0.15 + ratio * 10.0, 3),
                        x1=round(w * 0.25, 1),
                        y1=round(h * 0.25, 1),
                        x2=round(w * 0.75, 1),
                        y2=round(h * 0.75, 1),
                    )
                )

        max_conf = max((b.confidence for b in boxes), default=0.0)
        key = f"{site_id or 'global'}:{camera_id}"
        if max_conf >= self.settings.VISION_CONFIDENCE_THRESHOLD:
            self._consecutive_counts[key] += 1
        else:
            self._consecutive_counts[key] = 0

        hits = self._consecutive_counts[key]
        confirmed = hits >= self.settings.VISION_CONSECUTIVE_FRAMES

        # Annotate image and save
        draw = ImageDraw.Draw(img)
        for box in boxes:
            color = (255, 69, 0) if confirmed else ((255, 193, 7) if box.confidence >= 0.6 else (100, 180, 100))
            draw.rectangle([box.x1, box.y1, box.x2, box.y2], outline=color, width=3)
            tag = f"{box.label} {box.confidence:.2f}" + (" [MOCK]" if used_mock else f" [{used_provider}]")
            draw.text((box.x1 + 4, max(0.0, box.y1 - 14)), tag, fill=color)

        os.makedirs(self.settings.ANNOTATED_IMAGE_DIR, exist_ok=True)
        out_name = f"det_{uuid.uuid4().hex[:10]}.jpg"
        out_path = str(Path(self.settings.ANNOTATED_IMAGE_DIR) / out_name)
        img.save(out_path, format="JPEG")

        return DetectionOutput(
            boxes=boxes,
            max_confidence=round(max_conf, 3),
            mock=used_mock,
            confirmed=confirmed,
            consecutive_hits=hits,
            annotated_image_path=out_path,
            provider=used_provider,
        )


_detector: Optional[YoloDetector] = None


def get_detector() -> YoloDetector:
    global _detector
    if _detector is None:
        _detector = YoloDetector()
    return _detector
