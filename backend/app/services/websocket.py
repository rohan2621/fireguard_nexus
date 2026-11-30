"""WebSocket connection manager for live FireGuard Nexus events."""

from datetime import datetime, timezone
from typing import Any, Dict, List
from fastapi import WebSocket

from app.logging_config import get_logger

logger = get_logger(__name__)


class WebSocketManager:
    def __init__(self) -> None:
        self._connections: List[WebSocket] = []

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self._connections.append(ws)
        logger.info("WebSocket client connected", extra={"extra_data": {"clients": len(self._connections)}})

    def disconnect(self, ws: WebSocket) -> None:
        if ws in self._connections:
            self._connections.remove(ws)
            logger.info("WebSocket client disconnected", extra={"extra_data": {"clients": len(self._connections)}})

    async def broadcast(self, event_type: str, site_id: str, data: Dict[str, Any]) -> None:
        if not self._connections:
            return
        payload = {
            "type": event_type,
            "site_id": site_id,
            "data": data,
            "ts": datetime.now(timezone.utc).isoformat(),
        }
        dead: List[WebSocket] = []
        for ws in list(self._connections):
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)


ws_manager = WebSocketManager()
