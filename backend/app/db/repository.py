"""Repository interface and SQLAlchemy implementation (with PostGIS or Haversine distance)."""

import math
from abc import ABC, abstractmethod
from datetime import datetime, timedelta, timezone
from typing import List, Optional, Tuple
from sqlalchemy import delete, desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.models import Alert, Authority, Detection, Device, RiskSnapshot, Site, Telemetry, User


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Compute great-circle distance in kilometers between two WGS84 points."""
    r = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2.0) ** 2
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


class Repository(ABC):
    """Abstract data-access seam so storage/spatial backend can be swapped without touching services."""

    @abstractmethod
    async def list_sites(self) -> List[Site]: ...

    @abstractmethod
    async def get_site(self, site_id: str) -> Optional[Site]: ...

    @abstractmethod
    async def create_site(self, site: Site) -> Site: ...

    @abstractmethod
    async def update_site(self, site: Site) -> Site: ...

    @abstractmethod
    async def delete_site(self, site_id: str) -> bool: ...

    @abstractmethod
    async def list_devices(self, site_id: Optional[str] = None) -> List[Device]: ...

    @abstractmethod
    async def get_device(self, device_id: str) -> Optional[Device]: ...

    @abstractmethod
    async def create_device(self, device: Device) -> Device: ...

    @abstractmethod
    async def update_device(self, device: Device) -> Device: ...

    @abstractmethod
    async def add_telemetry(self, row: Telemetry) -> Telemetry: ...

    @abstractmethod
    async def get_latest_telemetry(
        self, site_id: str, source: Optional[str] = None, exclude_simulated: bool = False
    ) -> Optional[Telemetry]: ...

    @abstractmethod
    async def get_telemetry_history(self, site_id: str, hours: int = 24) -> List[Telemetry]: ...

    @abstractmethod
    async def add_risk_snapshot(self, snap: RiskSnapshot) -> RiskSnapshot: ...

    @abstractmethod
    async def get_latest_risk_snapshot(self, site_id: str) -> Optional[RiskSnapshot]: ...

    @abstractmethod
    async def list_authorities(self, active_only: bool = False) -> List[Authority]: ...

    @abstractmethod
    async def create_authority(self, auth: Authority) -> Authority: ...

    @abstractmethod
    async def find_nearest_authorities(self, lat: float, lon: float, limit: int = 2) -> List[Tuple[Authority, float]]: ...

    @abstractmethod
    async def add_alert(self, alert: Alert) -> Alert: ...

    @abstractmethod
    async def list_alerts(self, status: Optional[str] = None, site_id: Optional[str] = None) -> List[Alert]: ...

    @abstractmethod
    async def get_alert(self, alert_id: int) -> Optional[Alert]: ...

    @abstractmethod
    async def update_alert(self, alert: Alert) -> Alert: ...

    @abstractmethod
    async def add_detection(self, det: Detection) -> Detection: ...

    @abstractmethod
    async def get_recent_detections(self, site_id: str, minutes: int = 15) -> List[Detection]: ...

    @abstractmethod
    async def clear_site_detections(self, site_id: str) -> int: ...

    @abstractmethod
    async def get_user_by_username(self, username: str) -> Optional[User]: ...


class SQLAlchemyRepository(Repository):
    def __init__(self, session: AsyncSession):
        self.session = session
        self.settings = get_settings()

    async def list_sites(self) -> List[Site]:
        res = await self.session.execute(select(Site).order_by(Site.name))
        return list(res.scalars().all())

    async def get_site(self, site_id: str) -> Optional[Site]:
        res = await self.session.execute(select(Site).where(Site.id == site_id))
        return res.scalar_one_or_none()

    async def create_site(self, site: Site) -> Site:
        self.session.add(site)
        await self.session.commit()
        await self.session.refresh(site)
        return site

    async def update_site(self, site: Site) -> Site:
        await self.session.commit()
        await self.session.refresh(site)
        return site

    async def delete_site(self, site_id: str) -> bool:
        site = await self.get_site(site_id)
        if not site:
            return False
        await self.session.delete(site)
        await self.session.commit()
        return True

    async def list_devices(self, site_id: Optional[str] = None) -> List[Device]:
        stmt = select(Device).order_by(Device.id)
        if site_id:
            stmt = stmt.where(Device.site_id == site_id)
        res = await self.session.execute(stmt)
        return list(res.scalars().all())

    async def get_device(self, device_id: str) -> Optional[Device]:
        res = await self.session.execute(select(Device).where(Device.id == device_id))
        return res.scalar_one_or_none()

    async def create_device(self, device: Device) -> Device:
        self.session.add(device)
        await self.session.commit()
        await self.session.refresh(device)
        return device

    async def update_device(self, device: Device) -> Device:
        await self.session.commit()
        await self.session.refresh(device)
        return device

    async def add_telemetry(self, row: Telemetry) -> Telemetry:
        self.session.add(row)
        await self.session.commit()
        await self.session.refresh(row)
        return row

    async def get_latest_telemetry(
        self, site_id: str, source: Optional[str] = None, exclude_simulated: bool = False
    ) -> Optional[Telemetry]:
        stmt = select(Telemetry).where(Telemetry.site_id == site_id)
        if source:
            stmt = stmt.where(Telemetry.source == source)
        if exclude_simulated:
            stmt = stmt.where(Telemetry.simulated == False)  # noqa: E712
        stmt = stmt.order_by(desc(Telemetry.ts), desc(Telemetry.id)).limit(1)
        res = await self.session.execute(stmt)
        return res.scalar_one_or_none()

    async def get_telemetry_history(self, site_id: str, hours: int = 24) -> List[Telemetry]:
        cutoff = datetime.now(timezone.utc) - timedelta(hours=hours)
        stmt = (
            select(Telemetry)
            .where(Telemetry.site_id == site_id, Telemetry.ts >= cutoff)
            .order_by(Telemetry.ts.asc())
        )
        res = await self.session.execute(stmt)
        return list(res.scalars().all())

    async def add_risk_snapshot(self, snap: RiskSnapshot) -> RiskSnapshot:
        self.session.add(snap)
        await self.session.commit()
        await self.session.refresh(snap)
        return snap

    async def get_latest_risk_snapshot(self, site_id: str) -> Optional[RiskSnapshot]:
        stmt = (
            select(RiskSnapshot)
            .where(RiskSnapshot.site_id == site_id)
            .order_by(desc(RiskSnapshot.created_at), desc(RiskSnapshot.id))
            .limit(1)
        )
        res = await self.session.execute(stmt)
        return res.scalar_one_or_none()

    async def list_authorities(self, active_only: bool = False) -> List[Authority]:
        stmt = select(Authority).order_by(Authority.id)
        if active_only:
            stmt = stmt.where(Authority.active.is_(True))
        res = await self.session.execute(stmt)
        return list(res.scalars().all())

    async def create_authority(self, auth: Authority) -> Authority:
        self.session.add(auth)
        await self.session.commit()
        await self.session.refresh(auth)
        return auth

    async def find_nearest_authorities(self, lat: float, lon: float, limit: int = 2) -> List[Tuple[Authority, float]]:
        """Return nearest active authorities using Haversine (or PostGIS ST_Distance when enabled)."""
        authorities = await self.list_authorities(active_only=True)
        scored = [(auth, haversine_km(lat, lon, auth.lat, auth.lon)) for auth in authorities]
        scored.sort(key=lambda item: item[1])
        return scored[:limit]

    async def add_alert(self, alert: Alert) -> Alert:
        self.session.add(alert)
        await self.session.commit()
        await self.session.refresh(alert)
        return alert

    async def list_alerts(self, status: Optional[str] = None, site_id: Optional[str] = None) -> List[Alert]:
        stmt = select(Alert).order_by(desc(Alert.created_at), desc(Alert.id))
        if status:
            stmt = stmt.where(Alert.status == status)
        if site_id:
            stmt = stmt.where(Alert.site_id == site_id)
        res = await self.session.execute(stmt)
        return list(res.scalars().all())

    async def get_alert(self, alert_id: int) -> Optional[Alert]:
        res = await self.session.execute(select(Alert).where(Alert.id == alert_id))
        return res.scalar_one_or_none()

    async def update_alert(self, alert: Alert) -> Alert:
        await self.session.commit()
        await self.session.refresh(alert)
        return alert

    async def add_detection(self, det: Detection) -> Detection:
        self.session.add(det)
        await self.session.commit()
        await self.session.refresh(det)
        return det

    async def get_recent_detections(self, site_id: str, minutes: int = 15) -> List[Detection]:
        cutoff = datetime.now(timezone.utc) - timedelta(minutes=minutes)
        stmt = (
            select(Detection)
            .where(Detection.site_id == site_id, Detection.created_at >= cutoff)
            .order_by(desc(Detection.created_at))
        )
        res = await self.session.execute(stmt)
        return list(res.scalars().all())

    async def clear_site_detections(self, site_id: str) -> int:
        res = await self.session.execute(delete(Detection).where(Detection.site_id == site_id))
        await self.session.commit()
        return int(res.rowcount or 0)

    async def get_user_by_username(self, username: str) -> Optional[User]:
        res = await self.session.execute(select(User).where(User.username == username))
        return res.scalar_one_or_none()
