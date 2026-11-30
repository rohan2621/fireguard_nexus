import { mockWsBus } from "./mockWebSocket";
import type { WsEvent } from "./types";

export type WsConnectionState = "connected" | "reconnecting" | "offline" | "mock";

export function connectLiveSocket(
  isMock: boolean,
  apiUrl: string,
  onEvent: (ev: WsEvent) => void,
  onStateChange: (state: WsConnectionState) => void
): () => void {
  if (isMock) {
    onStateChange("mock");
    return mockWsBus.subscribe(onEvent);
  }

  let closed = false;
  let retryDelay = 1000;
  let ws: WebSocket | null = null;
  let reconnectTimer: number | null = null;

  const wsUrl = apiUrl.replace(/^http/, "ws").replace(/\/$/, "") + "/api/v1/ws/live";

  const open = () => {
    if (closed) return;
    try {
      ws = new WebSocket(wsUrl);
      ws.onopen = () => {
        retryDelay = 1000;
        onStateChange("connected");
      };
      ws.onmessage = (msg) => {
        try {
          const parsed = JSON.parse(msg.data) as WsEvent;
          if (parsed && parsed.type) onEvent(parsed);
        } catch {
          // ignore non-JSON frames
        }
      };
      ws.onclose = () => {
        if (closed) return;
        onStateChange("reconnecting");
        reconnectTimer = window.setTimeout(open, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 16000);
      };
      ws.onerror = () => {
        ws?.close();
      };
    } catch {
      onStateChange("offline");
    }
  };

  open();

  return () => {
    closed = true;
    if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    ws?.close();
  };
}
