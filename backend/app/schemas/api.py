"""Pydantic v2 schemas matching the FireGuard Nexus API contract."""

from datetime import datetime
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field, field_validator


DataMode = Literal["sensor", "satellite", "hybrid"]
SourceType = Literal["sensor", "online", "stale"]
RiskLevel = Literal["LOW", "MODERATE", "HIGH", "VERY_HIGH", "EXTREME"]
AuthorityType = Literal["forest_office", "fire_station", "police", "ward_office"]
ScenarioType = Literal["normal", "dry_wind", "fire_detected", "reset"]


class RiskFactorOut(BaseModel):
    name: str
    value: Any
    contribution: float


class RiskResponse(BaseModel):
    score: float
    level: RiskLevel
    factors: List[RiskFactorOut]
    source: SourceType
    model: str
    updated_at: datetime


class SiteCreate(BaseModel):
    id: Optional[str] = None
    name: str = Field(..., min_length=2, max_length=120)
    district: str = Field(..., min_length=2, max_length=80)
    province: str = Field(default="Bagmati", max_length=80)
    lat: float = Field(..., ge=26.0, le=31.0)
    lon: float = Field(..., ge=80.0, le=89.0)
    elevation_m: float = Field(default=500.0, ge=50.0, le=8849.0)
    slope_deg: float = Field(default=15.0, ge=0.0, le=90.0)
    data_mode: DataMode = "hybrid"


class SiteUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    district: Optional[str] = None
    province: Optional[str] = None
    elevation_m: Optional[float] = Field(default=None, ge=50.0, le=8849.0)
    slope_deg: Optional[float] = Field(default=None, ge=0.0, le=90.0)
    data_mode: Optional[DataMode] = None


class SiteOut(BaseModel):
    id: str
    name: str
    district: str
    province: str
    lat: float
    lon: float
    elevation_m: float
    slope_deg: float
    data_mode: DataMode
    current_risk_score: float
    current_risk_level: str
    current_source: str
    updated_at: datetime

    model_config = {"from_attributes": True}


class TelemetryIn(BaseModel):
    device_id: str = Field(..., min_length=2, max_length=64)
    ts: Optional[datetime] = None
    temperature_c: float = Field(..., ge=-40.0, le=85.0, description="Ambient temperature in Celsius")
    humidity_pct: float = Field(..., ge=0.0, le=100.0, description="Relative humidity percentage")
    wind_speed_ms: float = Field(..., ge=0.0, le=100.0, description="Wind speed in m/s")
    wind_dir_deg: Optional[float] = Field(default=None, ge=0.0, le=360.0)
    smoke_raw: Optional[int] = Field(default=None, ge=0, le=4095, description="MQ-2 analog reading (0-1023 on Uno)")
    battery_pct: Optional[float] = Field(default=None, ge=0.0, le=100.0)
    lat: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    lon: Optional[float] = Field(default=None, ge=-180.0, le=180.0)

    @field_validator("temperature_c", "humidity_pct", "wind_speed_ms")
    @classmethod
    def reject_nan(cls, v: float) -> float:
        import math
        if math.isnan(v) or math.isinf(v):
            raise ValueError("Sensor value must be finite")
        return v


class TelemetryOut(BaseModel):
    id: int
    site_id: str
    device_id: Optional[str]
    ts: datetime
    source: str
    simulated: bool
    temperature_c: float
    humidity_pct: float
    wind_speed_ms: float
    wind_dir_deg: Optional[float]
    precip_7d_mm: Optional[float]
    soil_moisture: Optional[float]
    battery_pct: Optional[float]

    model_config = {"from_attributes": True}


class DeviceCreate(BaseModel):
    id: str = Field(..., min_length=2, max_length=64)
    site_id: str
    name: str = Field(..., min_length=2, max_length=120)
    simulated: bool = False
    lat: Optional[float] = None
    lon: Optional[float] = None


class DeviceOut(BaseModel):
    id: str
    site_id: str
    name: str
    simulated: bool
    online: bool
    lat: Optional[float]
    lon: Optional[float]
    battery_pct: Optional[float]
    last_seen_at: Optional[datetime]


class AuthorityCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=160)
    type: AuthorityType
    phone: str = Field(..., min_length=5, max_length=32)
    lat: float = Field(..., ge=26.0, le=31.0)
    lon: float = Field(..., ge=80.0, le=89.0)
    district: str = Field(..., min_length=2, max_length=80)
    active: bool = True


class AuthorityOut(BaseModel):
    id: int
    name: str
    type: str
    phone: str
    lat: float
    lon: float
    district: str
    active: bool

    model_config = {"from_attributes": True}


class AlertAckIn(BaseModel):
    acked_by: str = Field(default="duty-ranger", min_length=1, max_length=80)


class AlertOut(BaseModel):
    id: int
    site_id: str
    authority_id: Optional[int]
    risk_level: str
    risk_score: float
    channel: str
    recipient: str
    status: str
    payload: Dict[str, Any]
    acked_by: Optional[str]
    acked_at: Optional[datetime]
    created_at: datetime

    model_config = {"from_attributes": True}


class SpreadSimIn(BaseModel):
    lat: float = Field(..., ge=26.0, le=31.0)
    lon: float = Field(..., ge=80.0, le=89.0)
    wind_speed_ms: float = Field(..., ge=0.0, le=80.0)
    wind_dir_deg: float = Field(..., ge=0.0, le=360.0)
    humidity_pct: float = Field(..., ge=0.0, le=100.0)
    slope_deg: float = Field(default=15.0, ge=0.0, le=90.0)


class DemoScenarioIn(BaseModel):
    site_id: str
    scenario: ScenarioType


class LoginIn(BaseModel):
    username: str
    password: str


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    username: str
    role: str


class StatsOut(BaseModel):
    sites_by_level: Dict[str, int]
    active_alerts: int
    devices_online: int
    avg_risk: float
