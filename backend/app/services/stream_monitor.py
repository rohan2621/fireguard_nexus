"""Background CCTV / Video / YouTube / RTSP stream monitoring service.

Extracts frames from:
- YouTube URLs (resolved via yt-dlp + ffmpeg)
- RTSP / HTTP video streams (via ffmpeg)
- Local MP4/WebM CCTV footage files (via ffmpeg)
- HTTP JPEG snapshot URLs (e.g., Phone IP Webcam)

Each extracted frame runs through the `Detector` interface (`YoloDetector`),
logs a `Detection` row, updates `CivilEngRiskModel` / `RiskModel`, triggers
`AlertService`, and broadcasts WebSocket events over `/api/v1/ws/live`.
"""

import asyncio
import os
import subprocess
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional
import httpx

from app.db.models import Detection, RiskSnapshot
from app.db.repository import SQLAlchemyRepository
from app.db.session import AsyncSessionLocal
from app.logging_config import get_logger
from app.services.alerts import AlertService
from app.services.risk import RiskInput, get_risk_model
from app.services.vision import get_detector
from app.services.websocket import ws_manager

logger = get_logger(__name__)

STREAM_UPLOAD_DIR = Path("data/streams")


@dataclass
class MonitoredStream:
    stream_id: str
    name: str
    site_id: str
    source_type: str  # youtube | rtsp | video_file | http_snapshot
    source_url: str
    interval_sec: float = 2.0
    status: str = "running"  # running | stopped | error
    error: Optional[str] = None
    frames_analyzed: int = 0
    last_detection: Optional[Dict[str, Any]] = None
    latest_frame_bytes: Optional[bytes] = None
    started_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    task: Optional[asyncio.Task] = None


def infer_source_type(url: str) -> str:
    low = url.strip().lower()
    if "youtube.com/" in low or "youtu.be/" in low:
        return "youtube"
    if low.startswith("rtsp://") or low.startswith("rtsps://"):
        return "rtsp"
    if low.endswith((".jpg", ".jpeg", ".png")) or "/shot.jpg" in low:
        return "http_snapshot"
    if low.startswith("http://") or low.startswith("https://"):
        return "rtsp"
    return "video_file"


def _resolve_youtube_stream_sync(youtube_url: str) -> tuple[str, bool]:
    import yt_dlp  # type: ignore

    ydl_opts = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "js_runtimes": {"node": {}},
    }
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(youtube_url, download=False)
        if not info:
            raise RuntimeError("Could not extract metadata from YouTube URL")
        is_live = bool(info.get("is_live"))
        vfmts = [
            f
            for f in (info.get("formats") or [])
            if f.get("url") and f.get("vcodec") not in (None, "none")
        ]
        if vfmts:
            vfmts.sort(
                key=lambda f: (
                    (f.get("height") or 0) <= 720,
                    f.get("protocol") == "https",
                    f.get("ext") == "mp4",
                    f.get("height") or 0,
                ),
                reverse=True,
            )
            return str(vfmts[0]["url"]), is_live
        if info.get("url"):
            return str(info["url"]), is_live
        raise RuntimeError("Could not extract playable video stream URL from YouTube")


def _grab_ffmpeg_frame_sync(stream_url: str, seek_sec: Optional[float] = None) -> bytes:
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error"]
    if seek_sec is not None and seek_sec > 0:
        cmd += ["-ss", f"{seek_sec:.2f}"]
    cmd += [
        "-i",
        stream_url,
        "-vframes",
        "1",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-q:v",
        "4",
        "pipe:1",
    ]
    proc = subprocess.run(cmd, capture_output=True, timeout=15)
    if proc.returncode != 0 or not proc.stdout:
        err = proc.stderr.decode("utf-8", errors="ignore").strip()
        raise RuntimeError(err or "ffmpeg returned empty frame")
    return proc.stdout


class StreamMonitorService:
    def __init__(self) -> None:
        self._streams: Dict[str, MonitoredStream] = {}

    def list_streams(self) -> List[Dict[str, Any]]:
        return [self._serialize(s) for s in self._streams.values()]

    def get_stream(self, stream_id: str) -> Optional[MonitoredStream]:
        return self._streams.get(stream_id)

    def _serialize(self, s: MonitoredStream) -> Dict[str, Any]:
        return {
            "stream_id": s.stream_id,
            "name": s.name,
            "site_id": s.site_id,
            "source_type": s.source_type,
            "source_url": s.source_url,
            "interval_sec": s.interval_sec,
            "status": s.status,
            "error": s.error,
            "frames_analyzed": s.frames_analyzed,
            "last_detection": s.last_detection,
            "has_frame": s.latest_frame_bytes is not None,
            "started_at": s.started_at,
        }

    async def start_stream(
        self,
        site_id: str,
        source_url: str,
        name: str = "CCTV Feed",
        source_type: Optional[str] = None,
        interval_sec: float = 2.5,
    ) -> Dict[str, Any]:
        stream_id = f"str-{uuid.uuid4().hex[:8]}"
        stype = source_type or infer_source_type(source_url)
        stream = MonitoredStream(
            stream_id=stream_id,
            name=name,
            site_id=site_id,
            source_type=stype,
            source_url=source_url,
            interval_sec=max(1.0, min(30.0, interval_sec)),
        )
        self._streams[stream_id] = stream
        stream.task = asyncio.create_task(self._worker(stream))
        return self._serialize(stream)

    async def stop_stream(self, stream_id: str) -> Optional[Dict[str, Any]]:
        s = self._streams.get(stream_id)
        if not s:
            return None
        s.status = "stopped"
        if s.task and not s.task.done():
            s.task.cancel()
        return self._serialize(s)

    async def _worker(self, s: MonitoredStream) -> None:
        resolved_url = s.source_url
        is_live_yt = False
        seek_offset = 0.0
        try:
            if s.source_type == "youtube":
                resolved_url, is_live_yt = await asyncio.to_thread(_resolve_youtube_stream_sync, s.source_url)

            while s.status == "running":
                try:
                    if s.source_type == "http_snapshot":
                        async with httpx.AsyncClient(timeout=6.0) as client:
                            r = await client.get(resolved_url)
                            r.raise_for_status()
                            frame_bytes = r.content
                    else:
                        use_seek = (
                            seek_offset
                            if (s.source_type == "video_file" or (s.source_type == "youtube" and not is_live_yt))
                            else None
                        )
                        frame_bytes = await asyncio.to_thread(_grab_ffmpeg_frame_sync, resolved_url, use_seek)
                        if use_seek is not None:
                            seek_offset += s.interval_sec

                    await self._process_frame(s, frame_bytes)
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    err_msg = str(exc)
                    if s.source_type in ("video_file", "youtube") and seek_offset > 0:
                        seek_offset = 0.0
                        if s.source_type == "youtube":
                            try:
                                resolved_url, is_live_yt = await asyncio.to_thread(
                                    _resolve_youtube_stream_sync, s.source_url
                                )
                            except Exception:
                                pass
                    else:
                        s.error = err_msg[:240]
                        logger.warning(
                            "Stream frame grab error",
                            extra={"extra_data": {"stream_id": s.stream_id, "error": s.error}},
                        )
                await asyncio.sleep(s.interval_sec)
        except asyncio.CancelledError:
            s.status = "stopped"
        except Exception as exc:
            s.status = "error"
            s.error = str(exc)[:240]
            logger.error("Stream worker exited with error", extra={"extra_data": {"stream_id": s.stream_id, "error": s.error}})

    async def _process_frame(self, s: MonitoredStream, frame_bytes: bytes) -> None:
        detector = get_detector()
        res = detector.detect(frame_bytes, site_id=s.site_id, camera_id=s.stream_id)
        s.frames_analyzed += 1
        s.error = None

        if res.annotated_image_path and os.path.exists(res.annotated_image_path):
            s.latest_frame_bytes = Path(res.annotated_image_path).read_bytes()
        else:
            s.latest_frame_bytes = frame_bytes

        boxes_json = [
            {"label": b.label, "confidence": b.confidence, "x1": b.x1, "y1": b.y1, "x2": b.x2, "y2": b.y2}
            for b in res.boxes
        ]
        s.last_detection = {
            "prediction": res.prediction,
            "is_real_fire": res.is_real_fire,
            "is_real_model": res.is_real_model,
            "mock": res.mock,
            "provider": res.provider,
            "confidence": res.max_confidence,
            "confirmed": res.confirmed,
            "consecutive_hits": res.consecutive_hits,
            "boxes": boxes_json,
            "ts": datetime.now(timezone.utc).isoformat(),
        }

        async with AsyncSessionLocal() as session:
            repo = SQLAlchemyRepository(session)
            site = await repo.get_site(s.site_id)
            det = await repo.add_detection(
                Detection(
                    site_id=s.site_id if site else None,
                    camera_id=s.stream_id,
                    confidence=res.max_confidence,
                    boxes=boxes_json,
                    annotated_image_path=res.annotated_image_path,
                    mock=res.mock,
                    confirmed=res.confirmed,
                )
            )
            if site:
                await ws_manager.broadcast(
                    "detection",
                    site.id,
                    {
                        "detection_id": det.id,
                        "stream_id": s.stream_id,
                        "confidence": res.max_confidence,
                        "confirmed": res.confirmed,
                        "is_real_fire": res.is_real_fire,
                        "prediction": res.prediction,
                        "mock": res.mock,
                    },
                )
                if res.confirmed:
                    latest = await repo.get_latest_telemetry(site.id)
                    pred = get_risk_model().predict(
                        RiskInput(
                            temperature_c=latest.temperature_c if latest else 30.0,
                            humidity_pct=latest.humidity_pct if latest else 40.0,
                            wind_speed_ms=latest.wind_speed_ms if latest else 4.0,
                            slope_deg=site.slope_deg,
                            confirmed_detection_15m=True,
                            is_real_fire=res.is_real_fire,
                        )
                    )
                    site.current_risk_score = pred.score
                    site.current_risk_level = pred.level
                    await repo.update_site(site)

                    factors_dicts = [{"name": f.name, "value": f.value, "contribution": f.contribution} for f in pred.factors]
                    await repo.add_risk_snapshot(
                        RiskSnapshot(
                            site_id=site.id,
                            score=pred.score,
                            level=pred.level,
                            factors=factors_dicts,
                            source=site.current_source,
                            model=pred.model,
                        )
                    )
                    await ws_manager.broadcast(
                        "risk_update",
                        site.id,
                        {"score": pred.score, "level": pred.level, "source": site.current_source, "model": pred.model},
                    )
                    alerts = await AlertService(repo).evaluate_and_dispatch(
                        site, pred.level, pred.score, confirmed_detection=True
                    )
                    for a in alerts:
                        await ws_manager.broadcast(
                            "alert",
                            site.id,
                            {
                                "alert_id": a.id,
                                "channel": a.channel,
                                "recipient": a.recipient,
                                "status": a.status,
                                "risk_level": a.risk_level,
                                "audio_url": a.payload.get("audio_url"),
                                "aspects_check": a.payload.get("aspects_check"),
                            },
                        )


stream_monitor = StreamMonitorService()
