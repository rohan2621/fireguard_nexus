import type { WsEvent } from "./types";

type Listener = (event: WsEvent) => void;

class MockWebSocketBus {
  private listeners = new Set<Listener>();
  private timer: number | null = null;
  private siteIds: string[] = [
    "site-chitwan-kasara",
    "site-chitwan-sauraha",
    "site-parsa-amlekhganj",
    "site-bardiya-thakurdwara",
    "site-shivapuri-panimuhan",
    "site-makwanpur-hetauda",
    "site-dang-ghorahi",
  ];

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    if (this.timer === null) {
      this.start();
    }
    return () => {
      this.listeners.delete(fn);
      if (this.listeners.size === 0 && this.timer !== null) {
        window.clearInterval(this.timer);
        this.timer = null;
      }
    };
  }

  emit(event: WsEvent): void {
    this.listeners.forEach((fn) => fn(event));
  }

  private start(): void {
    this.timer = window.setInterval(() => {
      const siteId = this.siteIds[Math.floor(Math.random() * this.siteIds.length)];
      const roll = Math.random();
      const ts = new Date().toISOString();
      if (roll < 0.65) {
        this.emit({
          type: "telemetry",
          site_id: siteId,
          ts,
          data: {
            device_id: "sim-dev-01",
            simulated: true,
            temperature_c: Number((25 + Math.random() * 11).toFixed(1)),
            humidity_pct: Number((32 + Math.random() * 34).toFixed(1)),
            wind_speed_ms: Number((2.0 + Math.random() * 6.5).toFixed(1)),
            source: "sensor",
          },
        });
      } else {
        const score = Number((30 + Math.random() * 42).toFixed(1));
        const level = score >= 70 ? "VERY_HIGH" : score >= 50 ? "HIGH" : "MODERATE";
        this.emit({
          type: "risk_update",
          site_id: siteId,
          ts,
          data: { score, level, source: "sensor", model: "rules-v1", simulated: true },
        });
      }
    }, 3800);
  }
}

export const mockWsBus = new MockWebSocketBus();
