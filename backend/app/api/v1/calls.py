"""Emergency Voice Call Bar endpoints: list Kokoro voices, preview speech, & place call."""

from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.api.deps import enforce_rate_limit, get_repo
from app.config import get_settings
from app.db.models import Alert
from app.db.repository import Repository
from app.services.notifications import get_notification_provider
from app.services.voice_tts import (
    list_available_voices,
    synthesize_call_audio,
    synthesize_preview_bytes,
)
from app.services.websocket import ws_manager

router = APIRouter(prefix="/calls", tags=["calls"])


class VoicePreviewIn(BaseModel):
    script: str = Field(..., min_length=2, max_length=1500)
    voice_id: str = Field(default="af_sarah")
    speed: float = Field(default=1.02, ge=0.6, le=1.5)


class PlaceCallIn(BaseModel):
    to_number: str = Field(..., min_length=5, max_length=32)
    recipient_name: str = Field(default="Duty Forest Officer", min_length=2, max_length=160)
    site_id: Optional[str] = None
    script: str = Field(..., min_length=2, max_length=1500)
    voice_id: str = Field(default="af_sarah")
    speed: float = Field(default=1.02, ge=0.6, le=1.5)


@router.get("/voices", dependencies=[Depends(enforce_rate_limit)])
async def get_voice_models() -> dict:
    info = list_available_voices()
    info["notify_provider"] = get_settings().NOTIFY_PROVIDER
    return info


@router.post("/preview", dependencies=[Depends(enforce_rate_limit)])
async def preview_voice(body: VoicePreviewIn) -> Response:
    wav_bytes = synthesize_preview_bytes(body.script, voice_id=body.voice_id, speed=body.speed)
    if not wav_bytes:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Kokoro voice model unavailable; check KOKORO_MODEL_PATH / KOKORO_VOICES_PATH",
        )
    return Response(content=wav_bytes, media_type="audio/wav")


@router.post("/place", dependencies=[Depends(enforce_rate_limit)])
async def place_manual_or_demo_call(body: PlaceCallIn, repo: Repository = Depends(get_repo)) -> dict:
    sites = await repo.list_sites()
    target_site_id = body.site_id or (sites[0].id if sites else "site-chitwan-kasara")
    site = await repo.get_site(target_site_id)
    if not site:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found")

    provider = get_notification_provider()
    res = await provider.place_call(body.to_number, body.script)

    alert = Alert(
        site_id=site.id,
        authority_id=None,
        risk_level=site.current_risk_level,
        risk_score=site.current_risk_score,
        channel="call",
        recipient=f"{body.recipient_name} ({body.to_number})",
        status=res.status,
        payload={
            "voice_script": body.script,
            "voice_id": body.voice_id,
            "voice_model": f"kokoro-82m ({body.voice_id})",
            "manual_call_bar": True,
            "provider": res.provider,
            "provider_detail": res.detail,
        },
    )
    saved = await repo.add_alert(alert)
    wav_path = synthesize_call_audio(saved.id, body.script, voice_id=body.voice_id, speed=body.speed)
    audio_url = None
    if wav_path:
        audio_url = f"/api/v1/alerts/{saved.id}/audio"
        p = dict(saved.payload)
        p["audio_url"] = audio_url
        saved.payload = p
        saved = await repo.update_alert(saved)

    await ws_manager.broadcast(
        "alert",
        site.id,
        {
            "alert_id": saved.id,
            "channel": "call",
            "recipient": saved.recipient,
            "status": saved.status,
            "provider": res.provider,
            "detail": res.detail,
            "risk_level": saved.risk_level,
            "audio_url": audio_url,
        },
    )

    return {
        "alert_id": saved.id,
        "site_id": site.id,
        "recipient": saved.recipient,
        "status": saved.status,
        "provider": res.provider,
        "detail": res.detail,
        "voice_id": body.voice_id,
        "audio_url": audio_url,
    }
