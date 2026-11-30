"""Application configuration loaded from environment variables and .env."""

from functools import lru_cache
from typing import List
from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    APP_NAME: str = "FireGuard Nexus"
    APP_ENV: str = "development"
    DEBUG: bool = True
    LOG_LEVEL: str = "INFO"

    # Database
    DATABASE_URL: str = "sqlite+aiosqlite:///./fireguard.db"
    USE_POSTGIS: bool = False

    # Cache
    REDIS_URL: str = "redis://localhost:6379/0"

    # CORS
    CORS_ORIGINS: List[str] = ["http://localhost:3000", "http://localhost:5173", "*"]

    @field_validator("CORS_ORIGINS", mode="before")
    @classmethod
    def parse_cors_origins(cls, v):
        if isinstance(v, str):
            v = v.strip()
            if v.startswith("["):
                import json
                return json.loads(v)
            return [item.strip() for item in v.split(",") if item.strip()]
        return v

    # Security / Auth
    JWT_SECRET: str = "fireguard-nexus-exhibition-secret-change-in-prod"
    JWT_ALGORITHM: str = "HS256"
    JWT_EXPIRE_MINUTES: int = 1440
    DEVICE_API_KEY: str = "fireguard-device-key-2026"

    # External Data Sources
    NASA_FIRMS_MAP_KEY: str = ""
    OPEN_METEO_BASE_URL: str = "https://api.open-meteo.com/v1"
    HTTP_TIMEOUT_SECONDS: float = 8.0
    ONLINE_REFRESH_MINUTES: int = 10
    ONLINE_CONCURRENCY: int = 6

    # Risk & Alerting
    RISK_MODEL: str = "civil-eng-v1"  # civil-eng-v1 | rules-v1
    HYBRID_STALE_MINUTES: int = 5
    ALERT_COOLDOWN_MINUTES: int = 30
    NOTIFY_PROVIDER: str = "log"

    # Twilio / Sparrow (future)
    TWILIO_ACCOUNT_SID: str = ""
    TWILIO_AUTH_TOKEN: str = ""
    TWILIO_FROM_NUMBER: str = ""
    SPARROW_SMS_TOKEN: str = ""
    SPARROW_SMS_FROM: str = ""

    # InOut.bot GSM voice call provider (active)
    INOUTBOT_API_KEY: str = ""
    INOUTBOT_DEFAULT_PHONE: str = ""   # real phone to redirect seeded fake authority numbers to
    INOUTBOT_LANGUAGE: str = ""
    INOUTBOT_STYLE: str = ""

    # Local Neural Voice (Kokoro-82M ONNX)
    KOKORO_MODEL_PATH: str = "C:/Users/unoth/manhwa/models/kokoro-v0_19.onnx"
    KOKORO_VOICES_PATH: str = "C:/Users/unoth/manhwa/models/voices.bin"
    KOKORO_VOICE_ID: str = "af_sarah"
    CALL_AUDIO_DIR: str = "data/calls"

    # Vision
    VISION_PROVIDER: str = "local"  # local | roboflow | gemini
    YOLO_WEIGHTS_PATH: str = "weights/fire_yolov8n.pt"
    ROBOFLOW_API_KEY: str = ""
    ROBOFLOW_MODEL_ID: str = "forest-fire-detection-q1201/1"
    GEMINI_API_KEY: str = ""
    ANNOTATED_IMAGE_DIR: str = "data/annotated"
    VISION_CONFIDENCE_THRESHOLD: float = 0.42
    VISION_CONSECUTIVE_FRAMES: int = 2

    # Ingestion
    MQTT_ENABLED: bool = False
    MQTT_BROKER_HOST: str = "localhost"
    MQTT_BROKER_PORT: int = 1883

    # Demo & Rate Limiting
    DEMO_MODE: bool = True
    DEMO_SIM_INTERVAL_SECONDS: int = 5
    RATE_LIMIT_PER_MINUTE: int = 120


@lru_cache
def get_settings() -> Settings:
    return Settings()
