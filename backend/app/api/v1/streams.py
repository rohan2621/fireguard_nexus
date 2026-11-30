"""Live CCTV, Video File, RTSP, and YouTube Stream Monitoring endpoints."""

import os
import uuid
from typing import Optional
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.api.deps import enforce_rate_limit, get_repo
from app.db.repository import Repository
from app.services.stream_monitor import STREAM_UPLOAD_DIR, stream_monitor

router = APIRouter(prefix="/streams", tags=["streams"])


class StartStreamIn(BaseModel):
    site_id: str
    name: str = Field(default="CCTV Live Stream", min_length=2, max_length=120)
    source_url: str = Field(..., min_length=3, max_length=1000)
    source_type: Optional[str] = None
    interval_sec: float = Field(default=2.5, ge=1.0, le=30.0)


@router.get("", dependencies=[Depends(enforce_rate_limit)])
async def list_streams() -> list:
    return stream_monitor.list_streams()


@router.post("/start", dependencies=[Depends(enforce_rate_limit)])
async def start_stream(body: StartStreamIn, repo: Repository = Depends(get_repo)) -> dict:
    site = await repo.get_site(body.site_id)
    if not site:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found")
    return await stream_monitor.start_stream(
        site_id=body.site_id,
        source_url=body.source_url,
        name=body.name,
        source_type=body.source_type,
        interval_sec=body.interval_sec,
    )


@router.post("/upload-video", dependencies=[Depends(enforce_rate_limit)])
async def upload_and_monitor_video(
    file: UploadFile = File(...),
    site_id: str = Form(default="site-chitwan-kasara"),
    name: str = Form(default="Uploaded CCTV Clip"),
    interval_sec: float = Form(default=2.0),
    repo: Repository = Depends(get_repo),
) -> dict:
    site = await repo.get_site(site_id)
    if not site:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found")
    data = await file.read()
    if not data:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Empty video file")

    os.makedirs(STREAM_UPLOAD_DIR, exist_ok=True)
    ext = os.path.splitext(file.filename or "clip.mp4")[1] or ".mp4"
    dest = STREAM_UPLOAD_DIR / f"vid_{uuid.uuid4().hex[:8]}{ext}"
    dest.write_bytes(data)

    return await stream_monitor.start_stream(
        site_id=site_id,
        source_url=str(dest),
        name=name,
        source_type="video_file",
        interval_sec=interval_sec,
    )


@router.post("/{stream_id}/stop")
async def stop_stream(stream_id: str) -> dict:
    res = await stream_monitor.stop_stream(stream_id)
    if not res:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Stream not found")
    return res


@router.get("/{stream_id}/frame")
async def get_stream_latest_frame(stream_id: str) -> Response:
    s = stream_monitor.get_stream(stream_id)
    if not s:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Stream not found")
    if not s.latest_frame_bytes:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No frame captured yet")
    return Response(content=s.latest_frame_bytes, media_type="image/jpeg")
